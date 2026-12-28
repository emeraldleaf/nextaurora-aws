using System.Net;
using System.Net.Sockets;
using System.Text;
using AwesomeAssertions;
using Microsoft.AspNetCore.Http.Features;
using NextAurora.Api;
using Xunit;

namespace NextAurora.Tests;

/// <summary>
/// Whether traces really reach the collector that Lambda runs next to the function. An app that traces hears
/// every other app in the process, so two of them at once get each other's messages. Classes with the same
/// collection name never run at the same time, and every class that turns tracing on needs this one.
/// </summary>
[Collection(OneAtATime)]
public class TracingTests
{
    internal const string OneAtATime = "Tracing";

    private const string TraceId = "5759e988bd862e3fe1be46a994272793";
    private const string Ada = "3f2a91c0-0000-0000-0000-000000000001";

    // The exporter hides its own errors, so nothing else would show that traces stopped arriving.
    [Fact]
    public async Task A_traced_request_arrives_with_the_IDs_to_find_it_by()
    {
        using var collector = new UdpClient(new IPEndPoint(IPAddress.Loopback, 0));
        await using var factory = new ApiFactory(connectionString: null, traceCollector: collector.Client.LocalEndPoint!.ToString());

        // A request that Lambda does not trace sends nothing, so the first message is the second request's.
        await SendAsync(factory, sampled: false);
        await SendAsync(factory, sampled: true);

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var trace = Read(await collector.ReceiveAsync(timeout.Token));

        trace.Should().Contain(Encoding.Latin1.GetString(Convert.FromHexString(TraceId))).And.Contain("GET /health").And.Contain("aws.xray.annotations")
            .And.Contain("request_id").And.Contain("20261227T153012Z-3f2a91c0");
        collector.Available.Should().Be(0);
    }

    [Fact]
    public async Task A_failed_request_takes_its_exception_along_and_leaves_the_browser_out()
    {
        using var collector = new UdpClient(new IPEndPoint(IPAddress.Loopback, 0));

        // Nothing listens on this port, so every query throws.
        await using var factory = new ApiFactory("Host=127.0.0.1;Port=1;Database=none;Username=none;Password=none", traceCollector: collector.Client.LocalEndPoint!.ToString());

        await SendAsync(factory, sampled: true, "/api/v1/orders", HttpStatusCode.InternalServerError);

        // The attempts to connect come first, and the request that they belong to last.
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        string trace;
        do trace = Read(await collector.ReceiveAsync(timeout.Token));
        while (!trace.Contains("GET /api/v1/orders", StringComparison.Ordinal));

        trace.Should().Contain("exception.stacktrace").And.Contain("RetryLimitExceededException")
            .And.NotContain("a-browser");
    }

    [Theory]
    [InlineData("Root=1-5759e988-bd862e3fe1be46a994272793;Parent=53995c3f42cd8ad8;Sampled=1", "00-5759e988bd862e3fe1be46a994272793-53995c3f42cd8ad8-01")]
    [InlineData("Root=1-5759e981-bd862e3fe1be46a994272793;Parent=53995c3f42cd8ad8;Sampled=1", "00-5759e981bd862e3fe1be46a994272793-53995c3f42cd8ad8-01")]
    [InlineData("Root=2-5759e988-bd862e3fe1be46a994272793;Parent=53995c3f42cd8ad8;Sampled=1", null)]
    [InlineData("Root=1-5759e988-bd862e3fe1be46a994272793;Parent=53995c3f42cd8ad8;Sampled=0;Lineage=1:a87bd80c:0", "00-5759e988bd862e3fe1be46a994272793-53995c3f42cd8ad8-00")]
    [InlineData("Root=1-5759e988-bd862e3fe1be46a994272793", null)]
    [InlineData("nonsense", null)]
    [InlineData(null, null)]
    public void Lambdas_trace_is_written_the_standard_way(string? lambdaTrace, string? expected) =>
        Tracing.ToTraceParent(lambdaTrace).Should().Be(expected);

    // Anyone can send this header. Followed, it would put a stranger's requests into a trace of ours.
    [Theory]
    [InlineData("Root=1-5759e988-bd862e3fe1be46a994272793;Parent=53995c3f42cd8ad8;Sampled=1", "00-5759e988bd862e3fe1be46a994272793-53995c3f42cd8ad8-01")]
    [InlineData(null, "")]
    public void A_callers_own_trace_is_replaced_by_Lambdas(string? lambdaTrace, string expected)
    {
        var request = new HttpRequestFeature { Headers = { TraceParent = "00-11111111111111111111111111111111-2222222222222222-01" } };

        Tracing.ContinueLambdasTrace(request, lambdaTrace);

        request.Headers.TraceParent.ToString().Should().Be(expected);
    }

    // A line about the format, the letters T1S for "sampled", and the trace in OpenTelemetry's own format. Every
    // byte becomes one character, so that both its texts and its IDs can be searched.
    internal static string Read(UdpReceiveResult received)
    {
        const string start = "{\"format\":\"json\",\"version\":1}\nT1S";
        var message = Encoding.ASCII.GetString(received.Buffer);
        message.Should().StartWith(start);
        return Encoding.Latin1.GetString(Convert.FromBase64String(message[start.Length..]));
    }

    private static async Task SendAsync(ApiFactory factory, bool sampled, string path = "/health", HttpStatusCode expected = HttpStatusCode.OK)
    {
        using var client = factory.CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(path, UriKind.Relative));
        request.Headers.Add(ApiFactory.CustomerHeader, Ada);
        request.Headers.Add("traceparent", $"00-{TraceId}-53995c3f42cd8ad8-{(sampled ? "01" : "00")}");
        request.Headers.Add("User-Agent", "a-browser");
        using var response = await client.SendAsync(request);
        response.StatusCode.Should().Be(expected);
    }
}
