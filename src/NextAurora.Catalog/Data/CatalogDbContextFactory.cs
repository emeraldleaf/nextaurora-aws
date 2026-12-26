using System.Diagnostics.CodeAnalysis;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Npgsql;

namespace NextAurora.Catalog.Data;

/// <summary>Lets "dotnet ef migrations add" build the model. It never connects to a database.</summary>
internal sealed class CatalogDbContextFactory : IDesignTimeDbContextFactory<CatalogDbContext>
{
    [SuppressMessage("Reliability", "CA2000:Dispose objects before losing scope", Justification = "The context uses it until the tool exits.")]
    public CatalogDbContext CreateDbContext(string[] args)
    {
        var options = new DbContextOptionsBuilder<CatalogDbContext>();
        CatalogDbContext.Configure(options, NpgsqlDataSource.Create("Host=localhost;Database=design-time"));
        return new CatalogDbContext(options.Options);
    }
}
