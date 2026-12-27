using System.Data.Common;

namespace NextAurora.Catalog;

/// <summary>What another module may ask of Catalog. It never sees Catalog's tables.</summary>
public interface ICatalogStock
{
    /// <summary>
    /// Takes the products out of stock inside the caller's transaction, so the caller's own changes
    /// and the stock succeed or fail together. The products stay locked until that transaction ends.
    /// </summary>
    /// <param name="quantities">Product ID to how many.</param>
    /// <returns>The products at today's name and price, or null when any is unknown or short. Then nothing changed.</returns>
    Task<IReadOnlyList<ReservedProduct>?> ReserveAsync(IReadOnlyDictionary<Guid, int> quantities, DbTransaction transaction, CancellationToken ct);

    /// <summary>
    /// Puts products back in stock inside the caller's transaction. It cannot tell whether that already
    /// happened, so the caller makes sure to ask only once. A product that is gone is skipped.
    /// </summary>
    Task ReturnAsync(IReadOnlyDictionary<Guid, int> quantities, DbTransaction transaction, CancellationToken ct);
}

public sealed record ReservedProduct(Guid Id, string Name, decimal Price, string Currency, int Quantity);
