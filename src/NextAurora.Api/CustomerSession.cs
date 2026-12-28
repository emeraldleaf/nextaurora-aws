using System.Diagnostics;
using System.Globalization;
using System.Security.Claims;

namespace NextAurora.Api;

/// <summary>
/// Puts the customer and their session on every log line, so the log can be read as a story: signed in,
/// looked at their orders, placed one, saw an error, signed out. When somebody asks for help, that is
/// where to look for what really happened.
/// </summary>
/// <remarks>
/// A session starts when the customer signs in and ends when they sign in again. Who they are comes from
/// the token that API Gateway has checked, so nobody can write into somebody else's session. The time of
/// the sign-in is in the token too, but it is a new one after a reload, so the browser tells us the first one.
/// </remarks>
internal static partial class CustomerSession
{
    private const string EventsPath = "/api/v1/session-events";
    private const string StartHeader = "Session-Started";

    private static readonly Func<ILogger, string, string, IDisposable?> BeginSession =
        LoggerMessage.DefineScope<string, string>("Customer {CustomerId} in session {SessionId}");

    /// <summary>Goes before the exception handler, so that an exception is logged as part of the session too.</summary>
    public static IApplicationBuilder UseCustomerSession(this WebApplication app)
    {
        var logger = app.Services.GetRequiredService<ILoggerFactory>().CreateLogger(typeof(CustomerSession));

        return app.Use(async (context, next) =>
        {
            // Nobody is signed in. API Gateway's log has the request, and there is no story to add it to.
            if (FindId(context) is not { } sessionId)
            {
                await next(context);
                return;
            }

            using (BeginSession(logger, context.User.FindFirstValue("sub")!, sessionId))
            {
                var started = Stopwatch.GetTimestamp();
                await next(context);

                // An event writes a line of its own, which says more than this one.
                if (!context.Request.Path.StartsWithSegments(EventsPath, StringComparison.Ordinal))
                {
                    LogRequest(logger, context.Request.Method, context.Request.Path, context.Response.StatusCode,
                        (long)Stopwatch.GetElapsedTime(started).TotalMilliseconds);
                }
            }
        });
    }

    /// <summary>What only the browser knows: when somebody arrives or leaves, and which errors they saw.</summary>
    public static IEndpointRouteBuilder MapSessionEvents(this IEndpointRouteBuilder app)
    {
        app.MapPost(EventsPath, (SessionEvent happened, HttpContext context, ILoggerFactory loggers) =>
        {
            // API Gateway already refuses a request without a valid token, as for the orders.
            if (FindId(context) is null) return Results.Unauthorized();

            var logger = loggers.CreateLogger(typeof(CustomerSession));
            switch (happened.Kind)
            {
                case "signedIn": LogSignedIn(logger); break;
                case "cameBack": LogCameBack(logger); break;
                case "signedOut": LogSignedOut(logger); break;
                case "sawError": LogSawError(logger, happened.ShortDetail); break;
                default: return Results.Problem("There is no such event.", statusCode: StatusCodes.Status400BadRequest);
            }

            return Results.NoContent();
        });
        return app;
    }

    /// <summary>
    /// For example "20261227T153012Z-3f2a91c0": when the customer signed in, and the start of their ID. Sorting by
    /// it puts the newest session first.
    /// </summary>
    public static string? FindId(HttpContext context)
    {
        if (context.User.FindFirstValue("sub") is not { Length: >= 8 } customerId) return null;
        if (ReadTime(context.User.FindFirstValue("auth_time")) is not { } signedIn) return null;

        // A renewed token keeps the time of the sign-in, but the tokens after a reload have a new one. The browser
        // could send any time. A wrong one only mixes up that customer's own log, so it just has to be possible.
        var start = ReadTime(context.Request.Headers[StartHeader].ToString()) is { } first
            && first <= signedIn && first >= signedIn.AddDays(-1) ? first : signedIn;

        return string.Create(CultureInfo.InvariantCulture, $"{start:yyyyMMdd'T'HHmmss'Z'}-{customerId.AsSpan(0, 8)}");
    }

    private static DateTimeOffset? ReadTime(string? seconds) =>
        long.TryParse(seconds, NumberStyles.None, CultureInfo.InvariantCulture, out var value)
        && value <= DateTimeOffset.MaxValue.ToUnixTimeSeconds()
            ? DateTimeOffset.FromUnixTimeSeconds(value)
            : null;

    [LoggerMessage(LogLevel.Information, "{Method} {Path} answered {Status} in {ElapsedMs} ms")]
    private static partial void LogRequest(ILogger logger, string method, string path, int status, long elapsedMs);

    [LoggerMessage(LogLevel.Information, "Customer signed in")]
    private static partial void LogSignedIn(ILogger logger);

    [LoggerMessage(LogLevel.Information, "Customer loaded the page again, and is still signed in")]
    private static partial void LogCameBack(ILogger logger);

    [LoggerMessage(LogLevel.Information, "Customer signed out")]
    private static partial void LogSignedOut(ILogger logger);

    // A warning: if the API failed, it has logged the error itself. If the page did, only this customer is stuck.
    [LoggerMessage(LogLevel.Warning, "Customer saw an error: {Detail}")]
    private static partial void LogSawError(ILogger logger, string detail);
}

/// <summary>The browser writes this, so it is only a hint, and it cannot fill the log.</summary>
internal sealed record SessionEvent(string? Kind, string? Detail)
{
    private const int MaxDetail = 300;

    public string ShortDetail => Detail is { Length: > MaxDetail } ? Detail[..MaxDetail] : Detail ?? "";
}
