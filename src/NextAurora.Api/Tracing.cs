using System.Diagnostics;
using AWS.Distro.OpenTelemetry.Exporter.Xray.Udp;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.Http.Features;
using NextAurora.Shared;
using OpenTelemetry;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;

namespace NextAurora.Api;

/// <summary>
/// Shows a request as a timeline in AWS X-Ray: Lambda's part, ours, and every query. ASP.NET Core and the
/// database driver already measure themselves. This only collects what they say and hands it over.
/// </summary>
internal static class Tracing
{
    // X-Ray can only search the values that are named here. It calls them annotations.
    private static readonly string[] SearchTerms = ["request_id", "session_id"];

    public static IServiceCollection AddTracing(this IServiceCollection services, IConfiguration configuration)
    {
        // Off, it costs nothing, not even at a cold start. Terraform switches it on with tracing_enabled.
        if (!configuration.GetValue<bool>("Tracing:Enabled")) return services;

        var resource = ResourceBuilder.CreateDefault().AddService("nextaurora-api");

        services.AddOpenTelemetry().WithTracing(tracing => tracing
            .SetResourceBuilder(resource)
            // Lambda decides which requests to trace, and everything here follows. Without this, each time the
            // app asks Lambda for its next request would be a trace too, and AWS charges for every trace.
            .SetSampler(new ParentBasedSampler(new AlwaysOffSampler()))
            .AddAspNetCoreInstrumentation(options =>
                options.EnrichWithHttpResponse = (request, response) => Describe(request, response.HttpContext))
            // The driver reports each query with its SQL, but never the values. The other one shows the call
            // that gets the database password.
            .AddSource("Npgsql", "System.Net.Http")
            // Lambda runs a small collector next to the function, and gives its address in this variable. Each
            // part is sent right away, because Lambda freezes the app after the answer.
            .AddProcessor(new SimpleActivityExportProcessor(new XrayUdpExporter(resource.Build(), configuration["AWS_XRAY_DAEMON_ADDRESS"]))));

        return services;
    }

    private static void Describe(Activity request, HttpContext context)
    {
        // The same IDs as in the log, so X-Ray can find the traces of a session, or the one behind an Error ID.
        request.SetTag("request_id", context.TraceIdentifier);
        request.SetTag("session_id", CustomerSession.FindId(context));
        request.SetTag("aws.xray.annotations", SearchTerms);

        // Which browser it was says something about a person, and nothing about where the time went.
        request.SetTag("user_agent.original", null);

        // The library's own option for this misses an exception that our handler has already answered. A
        // refused order is an exception too, but nothing failed there.
        if (context.Features.Get<IExceptionHandlerFeature>() is { Error: not StoreException and var error }) request.AddException(error);
    }

    /// <summary>
    /// Makes the request part of the trace that Lambda started. Lambda writes the trace in AWS's own format,
    /// and .NET reads the standard "traceparent" header. A caller's own header is replaced: anyone could send one.
    /// </summary>
    public static void ContinueLambdasTrace(IHttpRequestFeature features, string? lambdaTrace) =>
        features.Headers.TraceParent = ToTraceParent(lambdaTrace);

    // From "Root=1-5759e988-bd862e3fe1be46a994272793;Parent=53995c3f42cd8ad8;Sampled=1"
    // to   "00-5759e988bd862e3fe1be46a994272793-53995c3f42cd8ad8-01"
    internal static string? ToTraceParent(string? lambdaTrace)
    {
        var parts = (lambdaTrace ?? "").Split(';')
            .Select(part => part.Split('=', 2))
            .Where(part => part.Length == 2)
            .ToLookup(part => part[0], part => part[1], StringComparer.Ordinal);

        // The version at the start goes by its place. Its "1-" can also be in the middle, at the end of the time.
        var trace = parts["Root"].FirstOrDefault() is ['1', '-', .. var id] ? id.Replace("-", "", StringComparison.Ordinal) : null;
        var sampled = parts["Sampled"].FirstOrDefault() is "1" ? "01" : "00";
        var result = $"00-{trace}-{parts["Parent"].FirstOrDefault()}-{sampled}";

        return ActivityContext.TryParse(result, traceState: null, out _) ? result : null;
    }
}
