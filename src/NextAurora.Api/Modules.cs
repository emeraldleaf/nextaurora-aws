using NextAurora.Catalog;

namespace NextAurora.Api;

/// <summary>Every module in the store. A new one is added here, once, for both the API and the migrations.</summary>
internal static class Modules
{
    public static IServiceCollection AddModules(this IServiceCollection services, IConfiguration configuration) => services
        .AddDatabase(configuration)
        .AddCatalogModule();

    public static IEndpointRouteBuilder MapModules(this IEndpointRouteBuilder app) => app
        .MapCatalogModule();

    public static Task MigrateModulesAsync(this IServiceProvider services) => services
        .MigrateCatalogAsync();
}
