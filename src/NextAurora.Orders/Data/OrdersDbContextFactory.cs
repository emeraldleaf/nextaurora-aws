using System.Diagnostics.CodeAnalysis;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;
using Npgsql;

namespace NextAurora.Orders.Data;

/// <summary>Lets "dotnet ef migrations add" build the model. It never connects to a database.</summary>
internal sealed class OrdersDbContextFactory : IDesignTimeDbContextFactory<OrdersDbContext>
{
    [SuppressMessage("Reliability", "CA2000:Dispose objects before losing scope", Justification = "The context uses it until the tool exits.")]
    public OrdersDbContext CreateDbContext(string[] args)
    {
        var options = new DbContextOptionsBuilder<OrdersDbContext>();
        OrdersDbContext.Configure(options, NpgsqlDataSource.Create("Host=localhost;Database=design-time"));
        return new OrdersDbContext(options.Options);
    }
}
