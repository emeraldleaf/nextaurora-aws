using Microsoft.EntityFrameworkCore;
using NextAurora.Orders.Data;

namespace NextAurora.Orders.Features;

internal sealed class GetOrdersHandler(OrdersDbContext context)
{
    public const int MaxOrders = 50;

    /// <summary>
    /// The customer's orders, newest first. The customer is part of the query, so nobody else's can come back.
    /// When there are too many, the cancelled ones go first: an open order counts towards the limit for its
    /// product, so the customer has to be able to find it and cancel it.
    /// </summary>
    public Task<List<OrderDto>> HandleAsync(string customerId, CancellationToken ct) =>
        context.Orders.AsNoTracking()
            .Where(o => o.CustomerId == customerId)
            .OrderBy(o => o.CancelledAt != null).ThenByDescending(o => o.PlacedAt).ThenBy(o => o.Id)
            .Take(MaxOrders)
            .OrderByDescending(o => o.PlacedAt).ThenBy(o => o.Id)
            .Select(OrderDto.FromOrder)
            .ToListAsync(ct);
}
