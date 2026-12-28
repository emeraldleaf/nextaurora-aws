using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Logging;
using NextAurora.Catalog;
using NextAurora.Orders.Data;
using NextAurora.Orders.Domain;

namespace NextAurora.Orders.Features;

internal sealed partial class CancelOrderHandler(OrdersDbContext context, ICatalogStock stock, ILogger<CancelOrderHandler> logger)
{
    /// <summary>
    /// Cancels the order and returns its stock in one transaction. Cancelling again changes nothing and
    /// gives the same answer.
    /// </summary>
    /// <exception cref="OrderNotFoundException">This customer has no such order.</exception>
    public Task<OrderDto> HandleAsync(Guid id, string customerId, CancellationToken ct) =>
        // When a connection dies, everything in here runs again from the start, in a new transaction.
        context.Database.CreateExecutionStrategy().ExecuteAsync(token => CancelAsync(id, customerId, token), ct);

    private async Task<OrderDto> CancelAsync(Guid id, string customerId, CancellationToken ct)
    {
        context.ChangeTracker.Clear();
        await using var transaction = await context.Database.BeginTransactionAsync(ct);

        // Lock the order before looking at it. A second click waits here, and then sees it is cancelled.
        // The order comes first and its products second. Placing an order never waits for an order's
        // lock, so the two cannot block each other.
        var order = await context.Orders
            .FromSql($"""SELECT *, xmin FROM orders."Orders" WHERE "Id" = {id} AND "CustomerId" = {customerId} FOR UPDATE""")
            .SingleOrDefaultAsync(ct)
            ?? throw new OrderNotFoundException(id);

        if (order.CancelledAt is not null) return OrderDto.From(order);

        order.Cancel();
        await stock.ReturnAsync(order.Lines.ToDictionary(l => l.ProductId, l => l.Quantity), transaction.GetDbTransaction(), ct);
        await context.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        LogCancelled(id);
        return OrderDto.From(order);
    }

    [LoggerMessage(LogLevel.Information, "Order cancelled: {OrderId}")]
    private partial void LogCancelled(Guid orderId);
}
