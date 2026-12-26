using System.Linq.Expressions;
using NextAurora.Catalog.Domain;

namespace NextAurora.Catalog.Features;

internal sealed record ProductDto(
    Guid Id,
    string Name,
    string Description,
    decimal Price,
    string Currency,
    string Category,
    string SellerId,
    int StockQuantity,
    bool IsAvailable)
{
    /// <summary>Runs inside the SQL query, so only these columns leave the database.</summary>
    public static readonly Expression<Func<Product, ProductDto>> FromProduct = p => new ProductDto(
        p.Id, p.Name, p.Description, p.Price, p.Currency, p.Category!.Name, p.SellerId, p.StockQuantity, p.IsAvailable);
}
