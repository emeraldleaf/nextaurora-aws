using AwesomeAssertions;
using NextAurora.Catalog.Domain;
using Xunit;

namespace NextAurora.Tests;

public class ProductTests
{
    [Theory]
    [InlineData("", 10, 1)]
    [InlineData("Widget", 0, 1)]
    [InlineData("Widget", -1, 1)]
    [InlineData("Widget", 10, -1)]
    public void Create_rejects_a_missing_name_or_a_bad_price_or_stock(string name, int price, int stock)
    {
        var act = () => Create(name, price, stock);

        act.Should().Throw<ArgumentException>();
    }

    [Theory]
    [InlineData(0, false)]
    [InlineData(5, true)]
    public void Availability_follows_stock(int stock, bool available)
    {
        Create(stock: stock).IsAvailable.Should().Be(available);

        var adjusted = Create(stock: 1);
        adjusted.AdjustStock(stock);
        adjusted.IsAvailable.Should().Be(available);
        adjusted.StockQuantity.Should().Be(stock);
    }

    [Fact]
    public void UpdateDetails_changes_the_editable_fields()
    {
        var product = Create();

        product.UpdateDetails("New name", "New description", 49.99m);

        product.Name.Should().Be("New name");
        product.Description.Should().Be("New description");
        product.Price.Should().Be(49.99m);
        product.UpdatedAt.Should().NotBeNull();
    }

    private static Product Create(string name = "Widget", decimal price = 10, int stock = 1) =>
        Product.Create(name, "", price, "USD", Guid.NewGuid(), "seller-1", stock);
}
