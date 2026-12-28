using System.Collections.Concurrent;
using Microsoft.Extensions.Logging;

namespace NextAurora.Tests;

/// <summary>Keeps what the API logs, together with the request each line belongs to.</summary>
internal sealed class LogCollector : ILoggerProvider, ISupportExternalScope
{
    private readonly ConcurrentQueue<LogLine> _lines = new();
    private IExternalScopeProvider _scopes = new LoggerExternalScopeProvider();

    public IEnumerable<LogLine> Lines => _lines;

    public ILogger CreateLogger(string categoryName) => new Logger(this, categoryName);

    public void SetScopeProvider(IExternalScopeProvider scopeProvider) => _scopes = scopeProvider;

    public void Dispose()
    {
    }

    private sealed class Logger(LogCollector collector, string category) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => collector._scopes.Push(state);

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            var context = new Dictionary<string, string>(StringComparer.Ordinal);
            collector._scopes.ForEachScope((scope, found) =>
            {
                foreach (var (name, value) in scope as IEnumerable<KeyValuePair<string, object?>> ?? [])
                {
                    found[name] = $"{value}";
                }
            }, context);
            collector._lines.Enqueue(new(logLevel, category, formatter(state, exception), exception, context));
        }
    }
}

/// <param name="Context">What the API puts next to every line of a request, such as its ID.</param>
internal sealed record LogLine(LogLevel Level, string Category, string Message, Exception? Exception, IReadOnlyDictionary<string, string> Context)
{
    public string? RequestId => Context.GetValueOrDefault("RequestId");

    public string? SessionId => Context.GetValueOrDefault("SessionId");
}
