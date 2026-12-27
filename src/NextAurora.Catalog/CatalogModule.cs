using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using NextAurora.Catalog.Data;
using NextAurora.Catalog.Features;
using Npgsql;

namespace NextAurora.Catalog;

/// <summary>
/// The module's front door. Besides this, only <see cref="ICatalogStock"/> and what it returns are public. Everything else is
/// internal, so the compiler stops another module from using Catalog's tables or classes directly.
/// </summary>
public static class CatalogModule
{
    public static IServiceCollection AddCatalogModule(this IServiceCollection services)
    {
        services.AddDbContext<CatalogDbContext>((provider, options) => CatalogDbContext.Configure(
            options, provider.GetRequiredService<NpgsqlDataSource>()));

        services.AddScoped<GetProductsHandler>();
        services.AddScoped<GetProductByIdHandler>();
        services.AddScoped<SearchProductsHandler>();
        services.AddSingleton<ICatalogStock, ReserveStockHandler>();
        return services;
    }

    public static IEndpointRouteBuilder MapCatalogModule(this IEndpointRouteBuilder app)
    {
        var products = app.MapGroup("/api/v1/products");

        products.MapGet("/", async (GetProductsHandler handler, CancellationToken ct, int page = 1, int pageSize = Paging.DefaultSize) =>
            Results.Ok(await handler.HandleAsync(new Paging(page, pageSize), ct)));

        products.MapGet("/{id:guid}", async (Guid id, GetProductByIdHandler handler, CancellationToken ct) =>
            await handler.HandleAsync(id, ct) is { } product ? Results.Ok(product) : Results.NotFound());

        products.MapGet("/search", async (string query, SearchProductsHandler handler, CancellationToken ct, int page = 1, int pageSize = Paging.DefaultSize) =>
            SearchProductsHandler.FindProblem(query) is { } problem
                ? Results.Problem(problem, statusCode: StatusCodes.Status400BadRequest)
                : Results.Ok(await handler.HandleAsync(query, new Paging(page, pageSize), ct)));

        return app;
    }

    public static async Task MigrateCatalogAsync(this IServiceProvider services, CancellationToken ct = default)
    {
        await using var scope = services.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<CatalogDbContext>().Database;

        // The connection string's limit suits a web request. Building an index can take far longer.
        database.SetCommandTimeout(TimeSpan.FromSeconds(100));
        await database.MigrateAsync(ct);
    }
}
