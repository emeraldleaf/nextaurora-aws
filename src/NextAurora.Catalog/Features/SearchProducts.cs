using Microsoft.EntityFrameworkCore;
using NextAurora.Catalog.Data;

namespace NextAurora.Catalog.Features;

internal sealed class SearchProductsHandler(CatalogDbContext context)
{
    public const int MaxQueryLength = 200;

    private const string Escape = "\\";

    public async Task<List<ProductDto>> HandleAsync(string query, Paging paging, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(query))
        {
            return [];
        }

        // % and _ are wildcards in LIKE. Unescaped, a search for "%" would return the whole catalog.
        var literal = query
            .Replace(Escape, Escape + Escape, StringComparison.Ordinal)
            .Replace("%", Escape + "%", StringComparison.Ordinal)
            .Replace("_", Escape + "_", StringComparison.Ordinal);
        var pattern = $"%{literal}%";

        // A leading wildcard cannot use a normal index. Fine for a small catalog; use tsvector if it grows.
        return await context.Products.AsNoTracking()
            .Where(p => EF.Functions.ILike(p.Name, pattern, Escape) || EF.Functions.ILike(p.Description, pattern, Escape))
            .OrderBy(p => p.Id)
            .Skip(paging.Offset).Take(paging.Size)
            .Select(ProductDto.FromProduct)
            .ToListAsync(ct);
    }
}
