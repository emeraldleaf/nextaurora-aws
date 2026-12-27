using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using NextAurora.Catalog.Data;

namespace NextAurora.Catalog.Features;

internal sealed class ReserveStockHandler : ICatalogStock
{
    public async Task<IReadOnlyList<ReservedProduct>?> ReserveAsync(IReadOnlyDictionary<Guid, int> quantities, DbTransaction transaction, CancellationToken ct)
    {
        // A context of its own, on the caller's connection. If the caller has to start over, nothing
        // is left here from the first try.
        // The caller does the retrying. But without a retry setting of its own, this context would hide a
        // dead connection inside another exception, and the caller would not recognize it.
        var options = new DbContextOptionsBuilder<CatalogDbContext>()
            .UseNpgsql(transaction.Connection!, npgsql => npgsql.EnableRetryOnFailure()).Options;
        await using var context = new CatalogDbContext(options);
        await context.Database.UseTransactionAsync(transaction, ct);

        // FOR UPDATE makes a second buyer wait here until the first is done, and then see what is left.
        // Everyone locks in the same order, so two orders for the same products cannot block each other.
        var ids = quantities.Keys.ToArray();
        var products = await context.Products
            .FromSql($"""SELECT *, xmin FROM catalog."Products" WHERE "Id" = ANY({ids}) ORDER BY "Id" FOR UPDATE""")
            .ToListAsync(ct);

        if (products.Count != ids.Length || !products.TrueForAll(p => p.StockQuantity >= quantities[p.Id]))
        {
            return null;
        }

        foreach (var product in products)
        {
            product.Reserve(quantities[product.Id]);
        }

        await context.SaveChangesAsync(ct);
        return products.ConvertAll(p => new ReservedProduct(p.Id, p.Name, p.Price, p.Currency, quantities[p.Id]));
    }
}
