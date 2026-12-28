using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using AwesomeAssertions;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using NextAurora.Api;
using Xunit;

namespace NextAurora.Tests;

/// <summary>Whether the log tells what one customer went through.</summary>
public class CustomerSessionTests
{
    private const string Ada = "3f2a91c0-0000-0000-0000-000000000001";
    private const string AdasSession = "20261227T153012Z-3f2a91c0";

    // Nothing listens on this port, so every query throws.
    private const string NoDatabase = "Host=127.0.0.1;Port=1;Database=none;Username=none;Password=none";

    [Fact]
    public async Task An_error_is_part_of_the_session_it_happened_in()
    {
        await using var factory = new ApiFactory(NoDatabase);

        await SendAsync(factory, HttpMethod.Get, "/api/v1/orders", Ada);

        var error = factory.Logs.Lines.Single(l => l.Level == LogLevel.Error);
        error.SessionId.Should().Be(AdasSession);
        error.Context.Should().Contain("CustomerId", Ada);
        var request = factory.Logs.Lines.Single(l => l.Message.StartsWith("GET /api/v1/orders answered 500 in ", StringComparison.Ordinal));
        request.SessionId.Should().Be(AdasSession);
        request.RequestId.Should().Be(error.RequestId);
    }

    [Fact]
    public async Task A_visitor_who_is_not_signed_in_has_no_session()
    {
        await using var factory = new ApiFactory(NoDatabase);

        await SendAsync(factory, HttpMethod.Get, "/api/v1/products", customer: null);

        factory.Logs.Lines.Should().NotBeEmpty().And.OnlyContain(l => l.SessionId == null);
    }

    [Theory]
    [InlineData("signedIn", "Customer signed in", LogLevel.Information)]
    [InlineData("cameBack", "Customer loaded the page again, and is still signed in", LogLevel.Information)]
    [InlineData("signedOut", "Customer signed out", LogLevel.Information)]
    [InlineData("sawError", "Customer saw an error: request 42", LogLevel.Warning)]
    public async Task What_the_browser_tells_is_one_line_in_the_session(string kind, string message, LogLevel level)
    {
        await using var factory = new ApiFactory(connectionString: null);

        var status = await SendAsync(factory, HttpMethod.Post, "/api/v1/session-events", Ada, new { kind, detail = "request 42" });

        status.Should().Be(HttpStatusCode.NoContent);
        var line = factory.Logs.Lines.Where(l => l.SessionId is not null && l.Category.StartsWith("NextAurora", StringComparison.Ordinal)).Should().ContainSingle().Subject;
        line.Message.Should().Be(message);
        line.Level.Should().Be(level);
        line.SessionId.Should().Be(AdasSession);
    }

    [Fact]
    public async Task Nobody_can_write_into_somebody_elses_session()
    {
        const string grace = "77bb0000-0000-0000-0000-000000000002";
        await using var factory = new ApiFactory(connectionString: null);

        await SendAsync(factory, HttpMethod.Post, "/api/v1/session-events", grace,
            new { kind = "signedOut", customerId = Ada, sessionId = AdasSession, sub = Ada }, sessionStarted: ApiFactory.SignedInAt);

        var line = factory.Logs.Lines.Single(l => string.Equals(l.Message, "Customer signed out", StringComparison.Ordinal));
        line.SessionId.Should().Be("20261227T153012Z-77bb0000");
        line.Context.Should().Contain("CustomerId", grace);
    }

    [Fact]
    public async Task The_browser_cannot_fill_the_log_or_make_up_events()
    {
        await using var factory = new ApiFactory(connectionString: null);

        (await SendAsync(factory, HttpMethod.Post, "/api/v1/session-events", Ada, new { kind = "sawError", detail = new string('x', 10_000) })).Should().Be(HttpStatusCode.NoContent);
        (await SendAsync(factory, HttpMethod.Post, "/api/v1/session-events", Ada, new { kind = "madeUp" })).Should().Be(HttpStatusCode.BadRequest);
        (await SendAsync(factory, HttpMethod.Post, "/api/v1/session-events", customer: null, new { kind = "signedIn" })).Should().Be(HttpStatusCode.Unauthorized);

        factory.Logs.Lines.Where(l => l.Message.StartsWith("Customer", StringComparison.Ordinal)).Should().ContainSingle().Which.Message.Length.Should().BeLessThan(350);
    }

    [Theory]
    [InlineData(Ada, "1798385412", AdasSession)]
    [InlineData(Ada, null, null)]
    [InlineData(Ada, "yesterday", null)]
    [InlineData(Ada, "9223372036854775807", null)]
    [InlineData("short", "1798385412", null)]
    [InlineData(null, "1798385412", null)]
    public void Only_a_complete_token_makes_a_session(string? customerId, string? signedInAt, string? expected)
    {
        var claims = new[] { ("sub", customerId), ("auth_time", signedInAt) }.Where(c => c.Item2 is not null).Select(c => new Claim(c.Item1, c.Item2!));

        CustomerSession.FindId(new DefaultHttpContext { User = new(new ClaimsIdentity(claims, "Test")) }).Should().Be(expected);
    }

    [Fact]
    public async Task A_reload_stays_in_the_session()
    {
        await using var factory = new ApiFactory(NoDatabase);

        // Cognito wrote a new time into the token, 72 seconds after the first sign-in.
        await SendAsync(factory, HttpMethod.Post, "/api/v1/session-events", Ada, new { kind = "cameBack" }, sessionStarted: "1798385340");
        await SendAsync(factory, HttpMethod.Get, "/api/v1/orders", Ada, sessionStarted: "1798385340");

        factory.Logs.Lines.Select(l => l.SessionId).Where(id => id is not null).Distinct(StringComparer.Ordinal)
            .Should().Equal("20261227T152900Z-3f2a91c0");
    }

    [Theory]
    [InlineData("1798385413")] // After the sign-in that the token is from
    [InlineData("1798299011")] // More than a day before it
    [InlineData("yes")]
    [InlineData("-1")]
    [InlineData("1798385340, 1798385341")]
    [InlineData("9223372036854775807")]
    public void An_impossible_start_is_ignored(string sessionStarted)
    {
        var context = new DefaultHttpContext
        {
            User = new(new ClaimsIdentity([new("sub", Ada), new("auth_time", ApiFactory.SignedInAt)], "Test")),
            Request = { Headers = { ["Session-Started"] = sessionStarted } },
        };

        CustomerSession.FindId(context).Should().Be(AdasSession);
    }

    private static async Task<HttpStatusCode> SendAsync(ApiFactory factory, HttpMethod method, string path, string? customer, object? body = null, string? sessionStarted = null)
    {
        using var client = factory.CreateClient();
        using var request = new HttpRequestMessage(method, new Uri(path, UriKind.Relative)) { Content = body is null ? null : JsonContent.Create(body) };
        if (customer is not null) request.Headers.Add(ApiFactory.CustomerHeader, customer);
        if (sessionStarted is not null) request.Headers.Add("Session-Started", sessionStarted);
        using var response = await client.SendAsync(request);
        return response.StatusCode;
    }
}
