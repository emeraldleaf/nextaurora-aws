using System.Diagnostics;

namespace NextAurora.Api;

/// <summary>One line for each request of a signed-in customer: what they asked for, the answer, and how long it took.</summary>
/// <remarks>
/// It goes around the exception handler, so it sees the answer that the customer really got. API Gateway's log
/// has the requests of everybody else, and there is no session to add those to.
/// </remarks>
internal static partial class RequestLogging
{
    public static IApplicationBuilder UseRequestLogging(this WebApplication app)
    {
        var logger = app.Services.GetRequiredService<ILoggerFactory>().CreateLogger(typeof(RequestLogging));

        return app.Use(async (context, next) =>
        {
            var started = Stopwatch.GetTimestamp();
            await next(context);

            // An event writes a line of its own, which says more than this one.
            if (CustomerSession.FindId(context) is null || CustomerSession.IsEvent(context.Request)) return;

            LogRequest(logger, context.Request.Method, context.Request.Path, context.Response.StatusCode,
                (long)Stopwatch.GetElapsedTime(started).TotalMilliseconds);
        });
    }

    [LoggerMessage(LogLevel.Information, "{Method} {Path} answered {Status} in {ElapsedMs} ms")]
    private static partial void LogRequest(ILogger logger, string method, string path, int status, long elapsedMs);
}
