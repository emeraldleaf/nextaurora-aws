using Microsoft.AspNetCore.Diagnostics;
using NextAurora.Shared;

namespace NextAurora.Api;

/// <summary>
/// Every exception that nobody caught ends here. This decides what the caller gets and how serious it is, and
/// logs it once. So other code catches only what it can do something about, and never just to log.
/// </summary>
internal sealed partial class GlobalExceptionHandler(ILogger<GlobalExceptionHandler> logger) : IExceptionHandler
{
    public async ValueTask<bool> TryHandleAsync(HttpContext httpContext, Exception exception, CancellationToken cancellationToken)
    {
        var (status, detail) = exception switch
        {
            ConflictException => (StatusCodes.Status409Conflict, exception.Message),
            NotFoundException => (StatusCodes.Status404NotFound, exception.Message),
            // A bug or an outage. Its message can give away how the store is built, so it stays in the log.
            _ => (StatusCodes.Status500InternalServerError, null),
        };

        switch (exception)
        {
            case ConflictException refused:
                LogRefused(refused.Subject, refused.Id, refused.Message);
                break;
            case NotFoundException missing:
                LogNotFound(missing.Subject, missing.Id);
                break;
            default:
                LogFailed(exception, httpContext.Request.Method, httpContext.Request.Path);
                break;
        }

        // Program.cs adds the request's ID to this answer. A caller that takes no JSON gets the answer without
        // it, and still finds it in the header that API Gateway adds.
        await Results.Problem(detail, statusCode: status).ExecuteAsync(httpContext);

        // True means: done. .NET then does not log the exception a second time.
        return true;
    }

    // The dashboard counts refused orders by the first words of this line.
    [LoggerMessage(LogLevel.Information, "{Subject} refused: {Id} because: {Reason}")]
    private partial void LogRefused(string subject, Guid id, string reason);

    [LoggerMessage(LogLevel.Information, "{Subject} not found: {Id}")]
    private partial void LogNotFound(string subject, Guid id);

    // API Gateway counts the 500 that follows, and that sets off the alarm.
    [LoggerMessage(LogLevel.Error, "{Method} {Path} failed")]
    private partial void LogFailed(Exception exception, string method, string path);
}
