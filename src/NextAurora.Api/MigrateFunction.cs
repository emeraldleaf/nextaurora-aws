using System.Diagnostics.CodeAnalysis;
using Amazon.Lambda.Core;
using Amazon.Lambda.Serialization.SystemTextJson;
using Amazon.SecretsManager;
using Npgsql;

[assembly: LambdaSerializer(typeof(DefaultLambdaJsonSerializer))]

namespace NextAurora.Api;

/// <summary>
/// A second Lambda function in the same package as the API, so the migrations always match the
/// code. The deployment invokes it, because GitHub's runners cannot reach a private database.
/// </summary>
[SuppressMessage("Maintainability", "CA1515:Consider making public types internal", Justification = "Lambda calls it by name from outside the assembly.")]
public static class MigrateFunction
{
    public static async Task<string> HandleAsync()
    {
        await using var services = CreateServices();
        await services.MigrateModulesAsync();

        // Every time, so that a new password in the secret reaches the database with the same deployment.
        var secret = services.GetRequiredService<IConfiguration>()["Database:ApiSecret"]
            ?? throw new InvalidOperationException("Set Database:ApiSecret.");
        await services.GetRequiredService<NpgsqlDataSource>()
            .SetPasswordAsync("nextaurora_api", secret, services.GetRequiredService<IAmazonSecretsManager>());

        return "Migrations applied.";
    }

    // There is no web host here that would read the settings by itself. Without the file, EF Core writes every
    // query to the log, and errors for a new database although nothing is wrong.
    internal static ServiceProvider CreateServices()
    {
        var configuration = new ConfigurationBuilder()
            .SetBasePath(AppContext.BaseDirectory)
            .AddJsonFile("appsettings.json")
            .AddEnvironmentVariables()
            .Build();

        return new ServiceCollection()
            .AddSingleton<IConfiguration>(configuration)
            .AddLogging(logging => logging.AddConfiguration(configuration.GetSection("Logging")).AddConsole())
            .AddModules(configuration)
            .BuildServiceProvider();
    }
}
