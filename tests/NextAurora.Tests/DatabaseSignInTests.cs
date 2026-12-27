using System.Text.Json;
using Amazon.Runtime;
using Amazon.SecretsManager;
using Amazon.SecretsManager.Model;
using AwesomeAssertions;
using NextAurora.Api;
using Npgsql;
using Xunit;

namespace NextAurora.Tests;

/// <summary>
/// RDS changes the password every seven days while warm functions keep running.
/// These need a server that checks passwords, which the default container does.
/// </summary>
public sealed class DatabaseSignInTests(StoreFixture store) : IClassFixture<StoreFixture>
{
    private const string SecretArn = "arn:aws:secretsmanager:us-east-1:111122223333:secret:test";

    [Fact]
    public async Task A_new_connection_uses_the_password_as_it_is_now()
    {
        await using var admin = NpgsqlDataSource.Create(store.ConnectionString);
        var user = $"rotating_{Guid.NewGuid():N}";
        await ExecuteAsync(admin, $"CREATE ROLE {user} LOGIN PASSWORD 'first'");

        try
        {
            using var secrets = new FakeSecrets { Password = "first" };
            var connectionString = new NpgsqlConnectionStringBuilder(store.ConnectionString) { Username = user, Password = null, Pooling = false };
            await using var database = Database.FromSecret(connectionString.ConnectionString, SecretArn, secrets);
            await ExecuteAsync(database, "SELECT 1");

            await ExecuteAsync(admin, $"ALTER ROLE {user} PASSWORD 'second'");
            var withTheOldPassword = async () => await ExecuteAsync(database, "SELECT 1");
            (await withTheOldPassword.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be(PostgresErrorCodes.InvalidPassword);

            secrets.Password = "second";
            await ExecuteAsync(database, "SELECT 1");
        }
        finally
        {
            await ExecuteAsync(admin, $"DROP ROLE {user}");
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
