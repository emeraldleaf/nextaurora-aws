using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using Npgsql;

namespace NextAurora.Tests;

/// <summary>
/// Stands between the app and the database. It can stop passing anything on without closing a connection,
/// which is what happens to one that was idle while Lambda had the function frozen.
/// </summary>
internal sealed class SilentNetwork : IAsyncDisposable
{
    private readonly TcpListener _listener = new(IPAddress.Loopback, 0);
    private readonly CancellationTokenSource _stop = new();
    private readonly ConcurrentBag<TcpClient> _connections = [];
    private readonly NpgsqlConnectionStringBuilder _database;
    private readonly Task _accepting;
    private CancellationTokenSource _talking = new();

    public SilentNetwork(string connectionString)
    {
        _database = new NpgsqlConnectionStringBuilder(connectionString);
        _listener.Start();
        _accepting = AcceptAsync();
    }

    /// <summary>The way to the same database, through here.</summary>
    public string ConnectionString => new NpgsqlConnectionStringBuilder(_database.ConnectionString)
    {
        Host = IPAddress.Loopback.ToString(),
        Port = ((IPEndPoint)_listener.LocalEndpoint).Port,
    }.ConnectionString;

    /// <summary>Every connection that is open now goes silent. New ones work.</summary>
    public async Task GoSilentAsync()
    {
        var before = _talking;
        _talking = new CancellationTokenSource();
        await before.CancelAsync();
        before.Dispose();
    }

    public async ValueTask DisposeAsync()
    {
        await _stop.CancelAsync();
        await _accepting;
        foreach (var connection in _connections) connection.Dispose();
        _listener.Dispose();
        _talking.Dispose();
        _stop.Dispose();
    }

    private async Task AcceptAsync()
    {
        try
        {
            while (true)
            {
                var app = await _listener.AcceptTcpClientAsync(_stop.Token);
                var database = new TcpClient();
                _connections.Add(app);
                _connections.Add(database);
                await database.ConnectAsync(_database.Host!, _database.Port, _stop.Token);
                _ = CopyAsync(app, database, _talking.Token);
                _ = CopyAsync(database, app, _talking.Token);
            }
        }
        catch (OperationCanceledException)
        {
            // The test is over.
        }
    }

    private static async Task CopyAsync(TcpClient from, TcpClient to, CancellationToken talking)
    {
        try
        {
            await from.GetStream().CopyToAsync(to.GetStream(), talking);
            to.Client.Shutdown(SocketShutdown.Send);
        }
        catch (Exception e) when (e is OperationCanceledException or IOException or ObjectDisposedException or SocketException)
        {
            // Silent, or one side is gone. Neither side hears about it.
        }
    }
}
