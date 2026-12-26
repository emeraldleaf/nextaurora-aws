using Microsoft.Extensions.DependencyInjection;
using NextAurora.Catalog;
using NextAurora.Catalog.Data;
using NextAurora.Catalog.Domain;
using Npgsql;
using Testcontainers.PostgreSql;
using Xunit;

namespace NextAurora.Tests;

/// <summary>
/// The real API over a real, freshly migrated PostgreSQL. It starts a container by default. To
/// test without Docker, point NEXTAURORA_TEST_SERVER at any server: the tests create their own
/// database there and drop it afterwards.
/// </summary>
public sealed class StoreFixture : IAsyncLifetime
{
    private readonly string? _server = Environment.GetEnvironmentVariable("NEXTAURORA_TEST_SERVER");
    private readonly string _database = $"nextaurora_test_{Guid.NewGuid():N}";
    private PostgreSqlContainer? _container;
    private ApiFactory? _factory;

    public HttpClient Client { get; private set; } = null!;

    public string ConnectionString { get; private set; } = null!;

    public async Task InitializeAsync()
    {
        if (_server is null)
        {
            _container = new PostgreSqlBuilder("postgres:18-alpine").Build();
            await _container.StartAsync();
            ConnectionString = _container.GetConnectionString();
        }
        else
        {
            // MigrateAsync creates the database when it does not exist.
            ConnectionString = new NpgsqlConnectionStringBuilder(_server) { Database = _database }.ConnectionString;
        }

        _factory = new ApiFactory(ConnectionString);
        await _factory.Services.MigrateCatalogAsync();
        Client = _factory.CreateClient();
    }

    public async Task DisposeAsync()
    {
        if (_factory is not null)
        {
            if (_server is not null)
            {
                await using var scope = _factory.Services.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<CatalogDbContext>().Database.EnsureDeletedAsync();
            }

            await _factory.DisposeAsync();
        }

        if (_container is not null)
        {
            await _container.DisposeAsync();
        }
    }

    internal async Task<Product> AddProductAsync(string name, string category = "Test category")
    {
        await using var scope = _factory!.Services.CreateAsyncScope();
        var context = scope.ServiceProvider.GetRequiredService<CatalogDbContext>();

        var parent = Category.Create(category, "");
        var product = Product.Create(name, "", 9.99m, "USD", parent.Id, "seller-1", 10);
        context.AddRange(parent, product);
        await context.SaveChangesAsync();
        return product;
    }
}
