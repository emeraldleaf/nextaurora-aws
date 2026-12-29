using System.Security.Cryptography.X509Certificates;
using System.Text.Json;
using Amazon.Runtime;
using Amazon.SecretsManager;
using Amazon.SecretsManager.Model;
using AwesomeAssertions;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using NextAurora.Api;
using Npgsql;
using Xunit;

namespace NextAurora.Tests;

/// <summary>
/// A password can change while warm functions keep running. RDS does that to the owner's every seven days.
/// These need a server that checks passwords, which the default container does.
/// </summary>
public sealed class DatabaseSignInTests(StoreFixture store) : IClassFixture<StoreFixture>
{
    private const string SecretArn = "arn:aws:secretsmanager:us-east-1:111122223333:secret:test";

    [Fact]
    public async Task A_new_connection_uses_the_password_as_it_is_now()
    {
        var user = $"rotating_{Guid.NewGuid():N}";
        await store.ExecuteAsOwnerAsync($"CREATE ROLE {user} LOGIN PASSWORD 'first'");

        try
        {
            using var secrets = new FakeSecrets { Password = "first" };
            var connectionString = new NpgsqlConnectionStringBuilder(store.ConnectionString) { Username = user, Password = null, Pooling = false };
            await using var database = Database.FromSecret(connectionString.ConnectionString, SecretArn, secrets);
            await ExecuteAsync(database, "SELECT 1");

            await store.ExecuteAsOwnerAsync($"ALTER ROLE {user} PASSWORD 'second'");
            var withTheOldPassword = async () => await ExecuteAsync(database, "SELECT 1");
            (await withTheOldPassword.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be(PostgresErrorCodes.InvalidPassword);

            secrets.Password = "second";
            await ExecuteAsync(database, "SELECT 1");
        }
        finally
        {
            await store.ExecuteAsOwnerAsync($"DROP ROLE {user}");
        }
    }

    // Terraform makes the password and cannot reach the database. The migrate function can.
    [Fact]
    public async Task A_deployment_gives_the_APIs_user_the_password_from_its_secret()
    {
        var user = $"new_{Guid.NewGuid():N}";
        await store.ExecuteAsOwnerAsync($"CREATE ROLE {user} LOGIN");

        try
        {
            using var secrets = new FakeSecrets { Password = "it's \\ \"quoted\"" };
            await using var owner = NpgsqlDataSource.Create(store.OwnerConnectionString);

            await owner.SetPasswordAsync(user, SecretArn, secrets);

            var connectionString = new NpgsqlConnectionStringBuilder(store.ConnectionString) { Username = user, Password = null, Pooling = false };
            await using var database = Database.FromSecret(connectionString.ConnectionString, SecretArn, secrets);
            await using var command = database.CreateCommand("SELECT current_user::text");
            (await command.ExecuteScalarAsync()).Should().Be(user);
        }
        finally
        {
            await store.ExecuteAsOwnerAsync($"DROP ROLE {user}");
        }
    }

    // The orders tests show what the limit does. This one shows that the connection used on AWS has it.
    [Fact]
    public async Task A_stalled_transaction_ends_after_five_seconds()
    {
        using var secrets = new FakeSecrets { Password = new NpgsqlConnectionStringBuilder(store.ConnectionString).Password! };
        var connectionString = new NpgsqlConnectionStringBuilder(store.ConnectionString) { Password = null };
        await using var database = Database.FromSecret(connectionString.ConnectionString, SecretArn, secrets);

        await using var command = database.CreateCommand("SHOW idle_in_transaction_session_timeout");
        (await command.ExecuteScalarAsync()).Should().Be("5s");
    }

    // Without these two settings the API would talk to any server that answers under the database's name. No other
    // test would notice, because the PostgreSQL in the container has no certificate.
    [Fact]
    public async Task On_AWS_the_server_has_to_prove_that_it_is_the_database()
    {
        var settings = new Dictionary<string, string?>(StringComparer.Ordinal) { ["Database:Host"] = "db.example.com", ["Database:SecretArn"] = SecretArn };
        using var secrets = new FakeSecrets();
        await using var services = new ServiceCollection()
            .AddDatabase(new ConfigurationBuilder().AddInMemoryCollection(settings).Build())
            .AddSingleton<IAmazonSecretsManager>(secrets)
            .BuildServiceProvider();

        var connection = new NpgsqlConnectionStringBuilder(services.GetRequiredService<NpgsqlDataSource>().ConnectionString);

        connection.Host.Should().Be("db.example.com");
        connection.SslMode.Should().Be(SslMode.VerifyFull);
        var trusted = new X509Certificate2Collection();
        trusted.ImportFromPemFile(connection.RootCertificate!);
        trusted.Should().NotBeEmpty().And.OnlyContain(c => c.Subject.Contains("Amazon RDS", StringComparison.Ordinal));
    }

    private static async Task ExecuteAsync(NpgsqlDataSource database, string sql)
    {
        await using var command = database.CreateCommand(sql);
        await command.ExecuteNonQueryAsync();
    }

    private sealed class FakeSecrets() : AmazonSecretsManagerClient(new AnonymousAWSCredentials(), Amazon.RegionEndpoint.USEast1)
    {
        public string Password { get; set; } = "";

        public override Task<GetSecretValueResponse> GetSecretValueAsync(GetSecretValueRequest request, CancellationToken cancellationToken = default)
        {
            request.SecretId.Should().Be(SecretArn);
            return Task.FromResult(new GetSecretValueResponse
            {
                SecretString = JsonSerializer.Serialize(new { username = "ignored", password = Password }),
            });
        }
    }
}
