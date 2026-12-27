using Microsoft.EntityFrameworkCore;
using NextAurora.Catalog.Data;

namespace NextAurora.Catalog.Features;

internal sealed class SearchProductsHandler(CatalogDbContext context)
{
    public const int MaxQueryLength = 200;

    private const string Escape = "\\";

    /// <summary>Says why a search cannot run, or returns null if it can.</summary>
    public static string? FindProblem(string query) => query switch
    {
        { Length: > MaxQueryLength } => $"Search is limited to {MaxQueryLength} characters.",

        // PostgreSQL cannot store this character in text, so it refuses the whole query.
        _ when query.Contains('\0', StringComparison.Ordinal) => "Search text cannot contain a null character.",
        _ => null,
    };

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
