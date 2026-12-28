using NextAurora.Shared;

namespace NextAurora.Catalog.Domain;

internal sealed class ProductNotFoundException(Guid productId)
    : NotFoundException("Product", productId, "There is no such product.");
