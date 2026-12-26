using Microsoft.EntityFrameworkCore;
using NextAurora.Catalog.Data;

namespace NextAurora.Catalog.Features;

internal sealed class GetProductByIdHandler(CatalogDbContext context)
{
    public Task<ProductDto?> HandleAsync(Guid id, CancellationToken ct) =>
        context.Products.AsNoTracking()
            .Where(p => p.Id == id)
            .Select(ProductDto.FromProduct)
            .FirstOrDefaultAsync(ct);
}
