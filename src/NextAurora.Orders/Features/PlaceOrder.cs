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

/// <summary>The order, or why it conflicts with the store as it is now.</summary>
internal sealed record PlaceOrderResult(OrderDto? Order, string? Conflict = null);

internal sealed partial class PlaceOrderHandler(OrdersDbContext context, ICatalogStock stock, ILogger<PlaceOrderHandler> logger)
{
    /// <summary>
    /// Takes the stock and saves the order in one transaction, so there is never one without the other.
    /// </summary>
    public async Task<PlaceOrderResult> HandleAsync(Guid id, string customerId, PlaceOrderRequest request, CancellationToken ct)
    {
        var quantities = request.Lines!.ToDictionary(l => l!.ProductId, l => l!.Quantity);

        // When a connection dies, everything in here runs again from the start, in a new transaction.
        var result = await context.Database.CreateExecutionStrategy().ExecuteAsync(
            token => PlaceAsync(id, customerId, quantities, token), ct);

        // A refusal is a normal answer and not an error, so it does not set off the alarm.
        if (result.Conflict is { } reason) LogRefused(id, reason);
        return result;
    }

    private async Task<PlaceOrderResult> PlaceAsync(Guid id, string customerId, Dictionary<Guid, int> quantities, CancellationToken ct)
    {
        context.ChangeTracker.Clear();

        // Leaving this method without a commit undoes everything, including the stock.
        await using var transaction = await context.Database.BeginTransactionAsync(ct);
        var products = await stock.ReserveAsync(quantities, transaction.GetDbTransaction(), ct);

        // Look for an earlier copy of this order only now. If both arrive together, the second waits for
        // the first one's products above, and by now the first is saved.
        if (await context.Orders.AsNoTracking().SingleOrDefaultAsync(o => o.Id == id, ct) is { } earlier)
        {
            if (!IsSame(earlier, customerId, quantities)) return IdIsTaken;

            // A late retry must not look like a new order. The store then uses a new ID for the next one.
            if (earlier.CancelledAt is not null) return new(null, "You cancelled this order. To have it after all, order again.");

            LogRepeated(id);
            return new(OrderDto.From(earlier));
        }

        if (products is null)
        {
            return new(null, "A product in this order is no longer available in that quantity.");
        }

        if (products.Select(p => p.Currency).Distinct(StringComparer.Ordinal).Count() > 1)
        {
            return new(null, "An order can only hold products with prices in the same currency.");
        }

        if (await FindOverLimitAsync(customerId, products, ct) is { } tooMany)
        {
            return new(null, $"You can have {PlaceOrderRequest.MaxPerCustomer} of {tooMany.Name} at most, counting all your open orders.");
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
            return IdIsTaken;
        }

        await transaction.CommitAsync(ct);
        LogPlaced(id, order.Total, order.Currency);
        return new(OrderDto.From(order));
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

    private static PlaceOrderResult IdIsTaken => new(null, "Another order already has this ID.");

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

    [LoggerMessage(LogLevel.Information, "Order refused: {OrderId} because: {Reason}")]
    private partial void LogRefused(Guid orderId, string reason);
}
