using Microsoft.EntityFrameworkCore;
using NextAurora.Catalog.Data;
using NextAurora.Catalog.Domain;

namespace NextAurora.Catalog.Features;

internal sealed class GetProductByIdHandler(CatalogDbContext context)
{
    /// <exception cref="ProductNotFoundException">There is no such product.</exception>
    public async Task<ProductDto> HandleAsync(Guid id, CancellationToken ct) =>
        await context.Products.AsNoTracking()
            .Where(p => p.Id == id)
            .Select(ProductDto.FromProduct)
            .FirstOrDefaultAsync(ct)
        ?? throw new ProductNotFoundException(id);
}
