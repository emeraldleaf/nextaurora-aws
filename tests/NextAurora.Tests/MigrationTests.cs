using System.Data.Common;
using AwesomeAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using NextAurora.Catalog;
using NextAurora.Catalog.Data;
using Npgsql;
using Xunit;

namespace NextAurora.Tests;

public sealed class MigrationTests(StoreFixture store) : IClassFixture<StoreFixture>
{
    [Fact]
    public async Task Migrations_are_not_held_to_the_time_limit_of_a_web_request()
    {
        var connectionString = new NpgsqlConnectionStringBuilder(store.OwnerConnectionString) { CommandTimeout = 4 }.ConnectionString;
        await using var dataSource = NpgsqlDataSource.Create(connectionString);
        var timeouts = new CommandTimeouts();
        await using var services = new ServiceCollection()
            .AddSingleton(dataSource)
            .AddCatalogModule()
            .ConfigureDbContext<CatalogDbContext>(options => options.AddInterceptors(timeouts))
            .BuildServiceProvider();

        await services.MigrateCatalogAsync();

        timeouts.Seen.Should().NotBeEmpty().And.OnlyContain(seconds => seconds >= 60);
    }

    private sealed class CommandTimeouts : DbCommandInterceptor
    {
        public List<int> Seen { get; } = [];

        public override DbCommand CommandInitialized(CommandEndEventData eventData, DbCommand result)
        {
            Seen.Add(result.CommandTimeout);
            return result;
        }
    }
}
