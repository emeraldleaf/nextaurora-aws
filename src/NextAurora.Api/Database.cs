using System.Text.Json;
using Amazon.SecretsManager;
using Amazon.SecretsManager.Model;
using Npgsql;

namespace NextAurora.Api;

/// <summary>
/// The one database every module shares. On a developer's machine it comes from the
/// "nextaurora" connection string. On AWS it comes from Database:Host, Database:SecretArn and Database:User.
/// </summary>
internal static class Database
{
    public static IServiceCollection AddDatabase(this IServiceCollection services, IConfiguration configuration)
    {
        // Nothing is created until a module asks for a connection, so /health works without a database.
        services.AddSingleton<IAmazonSecretsManager>(_ => new AmazonSecretsManagerClient(new AmazonSecretsManagerConfig
        {
            // The SDK would wait longer than the function is allowed to run.
            Timeout = TimeSpan.FromSeconds(3),
            MaxErrorRetry = 1,
        }));

        return services.AddSingleton(provider => configuration["Database:SecretArn"] is { Length: > 0 } secretArn
            ? FromSecret(ForRds(configuration["Database:Host"], configuration["Database:User"]), secretArn, provider.GetRequiredService<IAmazonSecretsManager>())
            : NpgsqlDataSource.Create(LimitStalls(configuration.GetConnectionString("nextaurora")
                ?? throw new InvalidOperationException("Set ConnectionStrings:nextaurora, or Database:Host and Database:SecretArn."))));
    }

    /// <summary>
    /// Asks for the password each time a connection is opened, never keeping a copy, because it can change while
    /// the function is running. RDS gives the owner of the tables a new one every seven days, and the API's user
    /// gets one when somebody asks Terraform for it. A warm function rarely opens a second connection.
    /// </summary>
    internal static NpgsqlDataSource FromSecret(string connectionString, string secretArn, IAmazonSecretsManager secrets) =>
        new NpgsqlDataSourceBuilder(LimitStalls(connectionString))
            .UsePasswordProvider(
                _ => throw new NotSupportedException("Open database connections asynchronously."),
                async (_, ct) => await ReadPasswordAsync(secrets, secretArn, ct))
            .Build();

    private static async Task<string> ReadPasswordAsync(IAmazonSecretsManager secrets, string secret, CancellationToken ct = default)
    {
        // The name of the secret or its ARN. AWS takes either.
        var answer = await secrets.GetSecretValueAsync(new GetSecretValueRequest { SecretId = secret }, ct);
        using var json = JsonDocument.Parse(answer.SecretString);
        return json.RootElement.GetProperty("password").GetString()!;
    }

    /// <summary>
    /// Makes the password of a database user the one in the secret. The migrations create the API's user without
    /// one, because Terraform makes the password and cannot reach the database itself.
    /// </summary>
    internal static async Task SetPasswordAsync(this NpgsqlDataSource database, string user, string secret, IAmazonSecretsManager secrets)
    {
        // PostgreSQL takes no parameters in ALTER ROLE. So it puts the quotes around both values itself.
        await using var quote = database.CreateCommand("SELECT format('ALTER ROLE %I PASSWORD %L', $1, $2)");
        quote.Parameters.Add(new() { Value = user });
        quote.Parameters.Add(new() { Value = await ReadPasswordAsync(secrets, secret) });

        await using var alter = database.CreateCommand((string)(await quote.ExecuteScalarAsync())!);
        await alter.ExecuteNonQueryAsync();
    }

    private static string ForRds(string? host, string? user) => LimitWaiting(new NpgsqlConnectionStringBuilder
    {
        Host = host,
        Database = "nextaurora",
        // Without a setting, the owner of the tables. Only the migrations need to be that.
        Username = user ?? "nextaurora",

        // Check that the server really is this database, against the certificates AWS publishes for RDS.
        SslMode = SslMode.VerifyFull,
        RootCertificate = Path.Combine(AppContext.BaseDirectory, "rds-ca.pem"),

        // A function handles one request at a time, and a small database accepts few connections.
        MaxPoolSize = 2,
    }.ConnectionString);

    /// <summary>
    /// Lambda drops idle connections without telling the app. This gives up on a dead one after four and a half
    /// seconds, early enough to try again before the function's own ten-second limit. The tests use it too.
    /// </summary>
    internal static string LimitWaiting(string connectionString) => new NpgsqlConnectionStringBuilder(connectionString)
    {
        Timeout = 4,
        CommandTimeout = 4,

        // In milliseconds. After those four seconds, the driver asks the database to stop the query, and waits
        // for an answer. A dead connection gives none, and by default that costs two more seconds.
        CancellationTimeout = 500,
    }.ConnectionString;

    // A function that freezes halfway through an order still holds its locks, and RDS would let it keep
    // them for 24 hours. After five seconds without a word, PostgreSQL ends the transaction and frees them.
    // The last value counts, so a connection string can choose its own. Only the one for a developer's
    // machine does: there, a transaction without a word is somebody looking at a breakpoint.
    private static string LimitStalls(string connectionString)
    {
        var builder = new NpgsqlConnectionStringBuilder(connectionString);
        builder.Options = $"-c idle_in_transaction_session_timeout=5000 {builder.Options}".TrimEnd();
        return builder.ConnectionString;
    }
}
