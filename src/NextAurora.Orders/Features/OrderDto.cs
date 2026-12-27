using System.Linq.Expressions;
using NextAurora.Orders.Domain;

namespace NextAurora.Orders.Features;

internal sealed record OrderDto(Guid Id, DateTime PlacedAt, DateTime? CancelledAt, decimal Total, string Currency, IReadOnlyList<OrderLineDto> Lines)
{
    /// <summary>Runs inside the SQL query, so only these columns leave the database.</summary>
    public static readonly Expression<Func<Order, OrderDto>> FromOrder = o => new OrderDto(
        o.Id, o.PlacedAt, o.CancelledAt, o.Total, o.Currency,
        o.Lines.OrderBy(l => l.ProductName).Select(l => new OrderLineDto(l.ProductId, l.ProductName, l.Quantity, l.UnitPrice)).ToList());

    public static OrderDto From(Order order) => Compiled(order);

    private static readonly Func<Order, OrderDto> Compiled = FromOrder.Compile();
}

internal sealed record OrderLineDto(Guid ProductId, string ProductName, int Quantity, decimal UnitPrice);
