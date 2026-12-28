using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using NextAurora.Api;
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
    private ApiFactory? _owner;
    private ApiFactory? _factory;

    public HttpClient Client { get; private set; } = null!;

    /// <summary>For the user that owns the tables, as the migrations have it on AWS.</summary>
    public string OwnerConnectionString { get; private set; } = null!;

    /// <summary>For a user that may do what the API may, and nothing else.</summary>
    public string ConnectionString { get; private set; } = null!;

    public async Task InitializeAsync()
    {
        if (_server is null)
        {
            _container = new PostgreSqlBuilder("postgres:18-alpine").Build();
            await _container.StartAsync();
            OwnerConnectionString = _container.GetConnectionString();
        }
        else
        {
            // MigrateAsync creates the database when it does not exist.
            OwnerConnectionString = new NpgsqlConnectionStringBuilder(_server) { Database = _database }.ConnectionString;
        }

        // As on AWS, so that no test passes only because it may wait longer.
        OwnerConnectionString = Api.Database.LimitWaiting(OwnerConnectionString);
        _owner = new ApiFactory(OwnerConnectionString);
        await _owner.Services.MigrateModulesAsync();

        // A user of its own with the API's rights. Two runs on one server would overwrite each other's password.
        await ExecuteAsOwnerAsync($"CREATE ROLE {_database} LOGIN PASSWORD 'test' IN ROLE nextaurora_api");
        ConnectionString = new NpgsqlConnectionStringBuilder(OwnerConnectionString) { Username = _database, Password = "test" }.ConnectionString;
        _factory = new ApiFactory(ConnectionString);
        Client = _factory.CreateClient();
    }

    public async Task DisposeAsync()
    {
        if (_factory is not null) await _factory.DisposeAsync();

        if (_owner is not null)
        {
            if (_server is not null)
            {
                await ExecuteAsOwnerAsync($"DROP ROLE IF EXISTS {_database}");
                await using var scope = _owner.Services.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<CatalogDbContext>().Database.EnsureDeletedAsync();
            }

            await _owner.DisposeAsync();
        }

        if (_container is not null)
        {
            await _container.DisposeAsync();
        }
    }

    /// <summary>The API's own way into the database, with the limits it sets on every connection.</summary>
    internal NpgsqlDataSource Database => _factory!.Services.GetRequiredService<NpgsqlDataSource>();

    internal IEnumerable<LogLine> Log => _factory!.Logs.Lines;

    internal async Task<Product> AddProductAsync(string name, string category = "Test category", int stock = 10, string currency = "USD")
    {
        await using var scope = _owner!.Services.CreateAsyncScope();
        var context = scope.ServiceProvider.GetRequiredService<CatalogDbContext>();

        var parent = Category.Create(category, "");
        var product = Product.Create(name, "", 9.99m, currency, parent.Id, "seller-1", stock);
        context.AddRange(parent, product);
        await context.SaveChangesAsync();
        return product;
    }

    internal async Task<int> GetStockAsync(Guid productId)
    {
        await using var scope = _owner!.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<CatalogDbContext>().Products
            .Where(p => p.Id == productId).Select(p => p.StockQuantity).SingleAsync();
    }

    /// <summary>Ends every other connection to the test database, as a network does to idle ones.</summary>
    internal Task DropConnectionsAsync() => ExecuteAsOwnerAsync(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()");

    internal async Task ExecuteAsOwnerAsync(string sql)
    {
        await using var owner = NpgsqlDataSource.Create(new NpgsqlConnectionStringBuilder(OwnerConnectionString) { Pooling = false }.ConnectionString);
        await using var command = owner.CreateCommand(sql);
        await command.ExecuteNonQueryAsync();
    }
}
