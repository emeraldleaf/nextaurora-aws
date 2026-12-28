using System.Security.Claims;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace NextAurora.Tests;

internal sealed class ApiFactory(string? connectionString, string environment = "Testing", string? traceCollector = null, Action<IServiceCollection>? change = null)
    : WebApplicationFactory<Program>
{
    /// <summary>The header that says which customer a test request comes from. Only the tests know it.</summary>
    public const string CustomerHeader = "X-Test-Customer";

    /// <summary>When every test customer signed in, as Cognito writes it: 15:30:12 on December 27, 2026.</summary>
    public const string SignedInAt = "1798385412";

    /// <summary>Everything the API has logged so far.</summary>
    public LogCollector Logs { get; } = new();

    protected override void ConfigureWebHost(IWebHostBuilder builder) => builder
        .UseEnvironment(environment)
        .UseSetting("ConnectionStrings:nextaurora", connectionString)
        .UseSetting("Tracing:Enabled", traceCollector is null ? "false" : "true")
        .UseSetting("AWS_XRAY_DAEMON_ADDRESS", traceCollector)
        .ConfigureServices(services =>
        {
            services.AddSingleton<IStartupFilter, SignIn>().AddSingleton<ILoggerProvider>(Logs);
            change?.Invoke(services);
        });

    /// <summary>Stands in for API Gateway, which checks the token on AWS and passes on what it says.</summary>
    private sealed class SignIn : IStartupFilter
    {
        public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
        {
            app.Use((context, following) =>
            {
                if (context.Request.Headers[CustomerHeader].ToString() is { Length: > 0 } customer)
                {
                    context.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("sub", customer), new Claim("auth_time", SignedInAt)], "Test"));
                }

                return following(context);
            });
            next(app);
        };
    }
}
