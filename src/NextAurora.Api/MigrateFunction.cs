using System.Diagnostics.CodeAnalysis;
using Amazon.Lambda.Core;
using Amazon.Lambda.Serialization.SystemTextJson;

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
        var configuration = new ConfigurationBuilder().AddEnvironmentVariables().Build();

        await using var services = new ServiceCollection()
            .AddLogging(logging => logging.AddJsonConsole())
            .AddModules(configuration)
            .BuildServiceProvider();

        await services.MigrateModulesAsync();
        return "Migrations applied.";
    }
}
