using NextAurora.Shared;

namespace NextAurora.Orders.Domain;

/// <summary>For another customer's order too, so the answer does not say that it exists.</summary>
internal sealed class OrderNotFoundException(Guid orderId)
    : NotFoundException("Order", orderId, "You have no such order.");

internal sealed class OutOfStockException(Guid orderId)
    : ConflictException("Order", orderId, "A product in this order is no longer available in that quantity.");

internal sealed class OverLimitException(Guid orderId, string productName, int limit)
    : ConflictException("Order", orderId, $"You can have {limit} of {productName} at most, counting all your open orders.");

internal sealed class MixedCurrenciesException(Guid orderId)
    : ConflictException("Order", orderId, "An order can only hold products with prices in the same currency.");

internal sealed class OrderIdTakenException(Guid orderId, Exception? innerException = null)
    : ConflictException("Order", orderId, "Another order already has this ID.", innerException);

internal sealed class OrderCancelledException(Guid orderId)
    : ConflictException("Order", orderId, "You cancelled this order. To have it after all, order again.");
