using Microsoft.EntityFrameworkCore;
using NextAurora.Orders.Data;

namespace NextAurora.Orders.Features;

internal sealed class GetOrdersHandler(OrdersDbContext context)
{
    public const int MaxOrders = 50;

    /// <summary>The customer's newest orders. The customer is part of the query, so nobody else's can come back.</summary>
    public Task<List<OrderDto>> HandleAsync(string customerId, CancellationToken ct) =>
        context.Orders.AsNoTracking()
            .Where(o => o.CustomerId == customerId)
            .OrderByDescending(o => o.PlacedAt).ThenBy(o => o.Id)
            .Take(MaxOrders)
            .Select(OrderDto.FromOrder)
            .ToListAsync(ct);
}
