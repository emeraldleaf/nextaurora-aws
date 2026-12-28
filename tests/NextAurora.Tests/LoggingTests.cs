using System.Net;
using System.Text.Json;
using Amazon.Lambda.APIGatewayEvents;
using Amazon.Lambda.AspNetCoreServer.Internal;
using AwesomeAssertions;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Console;
using Microsoft.Extensions.Options;
using NextAurora.Api;
using Xunit;

namespace NextAurora.Tests;

/// <summary>What is left to find out what went wrong, after something did.</summary>
public class LoggingTests
{
    // Nothing listens on this port, so every query throws.
    private const string NoDatabase = "Host=127.0.0.1;Port=1;Database=none;Username=none;Password=none";

    [Fact]
    public async Task An_exception_is_logged_under_the_ID_the_customer_sees_and_tells_the_customer_nothing_else()
    {
        await using var factory = new ApiFactory(NoDatabase);
        using var client = factory.CreateClient();

        var response = await client.GetAsync(new Uri("/api/v1/products", UriKind.Relative));

        response.StatusCode.Should().Be(HttpStatusCode.InternalServerError);
        var body = await response.Content.ReadAsStringAsync();
        body.Should().NotContain("127.0.0.1").And.NotContain("Npgsql");
        using var problem = JsonDocument.Parse(body);
        problem.RootElement.EnumerateObject().Select(p => p.Name).Should().BeEquivalentTo("type", "title", "status", "requestId");

        var error = factory.Logs.Lines.Where(l => l.Level >= LogLevel.Error).Should().ContainSingle().Subject;
        error.Exception.Should().NotBeNull();
        error.Exception!.ToString().Should().MatchRegex(@"/src/NextAurora\.Catalog/\w+\.cs:line \d+", because: "the build keeps the symbols");
        error.RequestId.Should().Be(problem.RootElement.GetProperty("requestId").GetString());
    }

    [Fact]
    public void On_AWS_a_request_keeps_the_ID_that_API_Gateway_gave_it()
    {
        var features = new InvokeFeatures();

        RequestId.UseApiGatewayId(features, new APIGatewayHttpApiV2ProxyRequest { RequestContext = new() { RequestId = "from-api-gateway" } });

        ((IHttpRequestIdentifierFeature)features).TraceIdentifier.Should().Be("from-api-gateway");
    }

    // Without scopes the lines are written, but the request's ID is not on them.
    [Fact]
    public async Task The_real_log_writes_the_ID_on_every_line()
    {
        await using var factory = new ApiFactory(connectionString: null);

        factory.Services.GetRequiredService<IOptionsMonitor<ConsoleLoggerOptions>>().CurrentValue.FormatterName.Should().Be(ConsoleFormatterNames.Json);
        factory.Services.GetRequiredService<IOptionsMonitor<JsonConsoleFormatterOptions>>().CurrentValue.IncludeScopes.Should().BeTrue();
    }

    // It has no web host, so nothing gives it the API's log settings by itself.
    [Fact]
    public async Task The_migrate_function_logs_its_migrations_but_not_every_query()
    {
        await using var services = MigrateFunction.CreateServices();
        var logs = services.GetRequiredService<ILoggerFactory>();

        logs.CreateLogger("Microsoft.EntityFrameworkCore.Migrations").IsEnabled(LogLevel.Information).Should().BeTrue();
        logs.CreateLogger("Microsoft.EntityFrameworkCore.Database.Command").IsEnabled(LogLevel.Error).Should().BeFalse();
        services.GetRequiredService<IOptionsMonitor<ConsoleLoggerOptions>>().CurrentValue.FormatterName.Should().Be(ConsoleFormatterNames.Json);
    }
}
