using Microsoft.EntityFrameworkCore;
using NextAurora.Catalog.Data;

namespace NextAurora.Catalog.Features;

internal sealed class GetProductsHandler(CatalogDbContext context)
{
    public Task<List<ProductDto>> HandleAsync(Paging paging, CancellationToken ct) =>
        context.Products.AsNoTracking()
            .OrderBy(p => p.Id)
            .Skip(paging.Offset).Take(paging.Size)
            .Select(ProductDto.FromProduct)
            .ToListAsync(ct);
}
