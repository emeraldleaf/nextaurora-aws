using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using NextAurora.Catalog.Data;
using NextAurora.Catalog.Domain;

namespace NextAurora.Catalog.Features;

internal sealed class CatalogStock : ICatalogStock
{
    public async Task<IReadOnlyList<ReservedProduct>?> ReserveAsync(IReadOnlyDictionary<Guid, int> quantities, DbTransaction transaction, CancellationToken ct)
    {
        await using var context = await JoinAsync(transaction, ct);
        var products = await LockAsync(context, quantities.Keys, ct);

        if (products.Count != quantities.Count || !products.TrueForAll(p => p.StockQuantity >= quantities[p.Id]))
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

    public async Task ReturnAsync(IReadOnlyDictionary<Guid, int> quantities, DbTransaction transaction, CancellationToken ct)
    {
        await using var context = await JoinAsync(transaction, ct);

        foreach (var product in await LockAsync(context, quantities.Keys, ct))
        {
            product.Restock(quantities[product.Id]);
        }

        await context.SaveChangesAsync(ct);
    }

    // A context of its own, on the caller's connection. If the caller has to start over, nothing
    // is left here from the first try.
    // The caller does the retrying. But without a retry setting of its own, this context would hide a
    // dead connection inside another exception, and the caller would not recognize it.
    private static async Task<CatalogDbContext> JoinAsync(DbTransaction transaction, CancellationToken ct)
    {
        var options = new DbContextOptionsBuilder<CatalogDbContext>()
            .UseNpgsql(transaction.Connection!, npgsql => npgsql.EnableRetryOnFailure()).Options;
        var context = new CatalogDbContext(options);
        await context.Database.UseTransactionAsync(transaction, ct);
        return context;
    }

    // FOR UPDATE makes a second buyer wait here until the first is done, and then see what is left.
    // Everyone locks in the same order, so two orders for the same products cannot block each other.
    private static Task<List<Product>> LockAsync(CatalogDbContext context, IEnumerable<Guid> productIds, CancellationToken ct)
    {
        var ids = productIds.ToArray();
        return context.Products
            .FromSql($"""SELECT *, xmin FROM catalog."Products" WHERE "Id" = ANY({ids}) ORDER BY "Id" FOR UPDATE""")
            .ToListAsync(ct);
    }
}
