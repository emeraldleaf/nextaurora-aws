namespace NextAurora.Orders.Domain;

/// <summary>
/// What a customer ordered. It keeps each product's name and price as they were, whatever happens to
/// the catalog later. The only thing that can still happen to it is that the customer cancels it.
/// </summary>
internal sealed class Order
{
    private readonly List<OrderLine> _lines = [];

    public Guid Id { get; private set; }
    public string CustomerId { get; private set; } = "";
    public string Currency { get; private set; } = "";
    public decimal Total { get; private set; }
    public DateTime PlacedAt { get; private set; }
    public DateTime? CancelledAt { get; private set; }
    public IReadOnlyList<OrderLine> Lines => _lines;

    private Order() { }

    public static Order Place(Guid id, string customerId, string currency, IReadOnlyCollection<OrderLine> lines)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(customerId);
        ArgumentException.ThrowIfNullOrWhiteSpace(currency);
        if (lines.Count == 0)
            throw new ArgumentException("An order needs at least one line.", nameof(lines));

        var order = new Order
        {
            Id = id,
            CustomerId = customerId,
            Currency = currency,
            Total = lines.Sum(l => l.Quantity * l.UnitPrice),
            PlacedAt = DateTime.UtcNow
        };
        order._lines.AddRange(lines);
        return order;
    }

    public void Cancel()
    {
        // The stock goes back with this, and must do so only once.
        if (CancelledAt is not null)
            throw new InvalidOperationException("The order is already cancelled.");

        CancelledAt = DateTime.UtcNow;
    }
}

internal sealed record OrderLine(Guid ProductId, string ProductName, int Quantity, decimal UnitPrice);
