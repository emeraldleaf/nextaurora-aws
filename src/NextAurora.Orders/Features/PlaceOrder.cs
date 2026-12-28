using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Logging;
using NextAurora.Catalog;
using NextAurora.Orders.Data;
using NextAurora.Orders.Domain;
using Npgsql;

namespace NextAurora.Orders.Features;

/// <summary>Only what the customer decides. Names and prices come from the catalog, never from the request.</summary>
internal sealed record PlaceOrderRequest(IReadOnlyList<PlaceOrderLine?>? Lines)
{
    public const int MaxLines = 20;

    /// <summary>
    /// How many of one product a customer can have in all their open orders together. There are no
    /// payments yet, so without a limit one customer could take everything.
    /// </summary>
    public const int MaxPerCustomer = 5;

    /// <summary>Says why the order cannot be placed as it was sent, or returns null if it can.</summary>
    public string? FindProblem() => Lines switch
    {
        null or { Count: 0 } => "An order needs at least one product.",
        { Count: > MaxLines } => $"An order is limited to {MaxLines} products.",
        _ when Lines.Any(l => l is null or { Quantity: < 1 or > MaxPerCustomer }) => $"Order between 1 and {MaxPerCustomer} of each product.",
        _ when Lines.DistinctBy(l => l!.ProductId).Count() != Lines.Count => "List each product once.",
        _ => null,
    };
}

internal sealed record PlaceOrderLine(Guid ProductId, int Quantity);

internal sealed partial class PlaceOrderHandler(OrdersDbContext context, ICatalogStock stock, ILogger<PlaceOrderHandler> logger)
{
    /// <summary>
    /// Takes the stock and saves the order in one transaction, so there is never one without the other.
    /// </summary>
    /// <exception cref="NextAurora.Shared.ConflictException">The order does not fit the store as it is now. Then nothing changed.</exception>
    public Task<OrderDto> HandleAsync(Guid id, string customerId, PlaceOrderRequest request, CancellationToken ct)
    {
        var quantities = request.Lines!.ToDictionary(l => l!.ProductId, l => l!.Quantity);

        // When a connection dies, everything in here runs again from the start, in a new transaction.
        return context.Database.CreateExecutionStrategy().ExecuteAsync(
            token => PlaceAsync(id, customerId, quantities, token), ct);
    }

    private async Task<OrderDto> PlaceAsync(Guid id, string customerId, Dictionary<Guid, int> quantities, CancellationToken ct)
    {
        context.ChangeTracker.Clear();

        // Leaving this method without a commit undoes everything, including the stock. An
        // exception does that too.
        await using var transaction = await context.Database.BeginTransactionAsync(ct);
        var products = await stock.ReserveAsync(quantities, transaction.GetDbTransaction(), ct);

        // Look for an earlier copy of this order only now. If both arrive together, the second waits for
        // the first one's products above, and by now the first is saved.
        if (await context.Orders.AsNoTracking().SingleOrDefaultAsync(o => o.Id == id, ct) is { } earlier)
        {
            if (!IsSame(earlier, customerId, quantities)) throw new OrderIdTakenException(id);

            // A late retry must not look like a new order. The store then uses a new ID for the next one.
            if (earlier.CancelledAt is not null) throw new OrderCancelledException(id);

            LogRepeated(id);
            return OrderDto.From(earlier);
        }

        // Only now, and not already in Catalog: a second click on the last one is the same order, not a sold-out one.
        if (products is null) throw new OutOfStockException(id);

        if (products.Select(p => p.Currency).Distinct(StringComparer.Ordinal).Count() > 1) throw new MixedCurrenciesException(id);

        if (await FindOverLimitAsync(customerId, products, ct) is { } tooMany)
        {
            throw new OverLimitException(id, tooMany.Name, PlaceOrderRequest.MaxPerCustomer);
        }

        var order = Order.Place(id, customerId, products[0].Currency,
            [.. products.Select(p => new OrderLine(p.Id, p.Name, p.Quantity, p.Price))]);
        context.Add(order);

        try
        {
            await context.SaveChangesAsync(ct);
        }
        catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            // Two orders with one ID at the same moment, for different products.
            throw new OrderIdTakenException(id, e);
        }

        await transaction.CommitAsync(ct);
        LogPlaced(id, order.Total, order.Currency);
        return OrderDto.From(order);
    }

    // Call this only after the stock is reserved. Another order for the same product then waits for this
    // one to finish, so two orders at the same moment cannot both fit under the limit.
    private async Task<ReservedProduct?> FindOverLimitAsync(string customerId, IReadOnlyList<ReservedProduct> products, CancellationToken ct)
    {
        var ids = products.Select(p => p.Id).ToArray();
        var alreadyOrdered = await context.Orders
            .Where(o => o.CustomerId == customerId && o.CancelledAt == null)
            .SelectMany(o => o.Lines)
            .Where(l => ids.Contains(l.ProductId))
            .GroupBy(l => l.ProductId)
            .Select(g => new { ProductId = g.Key, Quantity = g.Sum(l => l.Quantity) })
            .ToDictionaryAsync(g => g.ProductId, g => g.Quantity, ct);

        return products.FirstOrDefault(p => alreadyOrdered.GetValueOrDefault(p.Id) + p.Quantity > PlaceOrderRequest.MaxPerCustomer);
    }

    private static bool IsSame(Order order, string customerId, Dictionary<Guid, int> quantities) =>
        string.Equals(order.CustomerId, customerId, StringComparison.Ordinal)
        && order.Lines.Count == quantities.Count
        && order.Lines.All(l => quantities.TryGetValue(l.ProductId, out var quantity) && quantity == l.Quantity);

    // Every line already carries the customer's session, so these only say what happened to the order. The
    // dashboard counts them by their first words.
    [LoggerMessage(LogLevel.Information, "Order placed: {OrderId} for {Total} {Currency}")]
    private partial void LogPlaced(Guid orderId, decimal total, string currency);

    [LoggerMessage(LogLevel.Information, "Order repeated: {OrderId} was already placed, so nothing changed")]
    private partial void LogRepeated(Guid orderId);
}
