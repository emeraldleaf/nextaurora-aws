using AwesomeAssertions;
using NextAurora.Catalog.Features;
using Xunit;

namespace NextAurora.Tests;

public class PagingTests
{
    // Every catalog in the tests is smaller than one page, so asking the API would not show a missing limit.
    [Theory]
    [InlineData(0, 50)]
    [InlineData(1, 1)]
    [InlineData(100, 100)]
    [InlineData(101, 50)]
    public void A_page_never_holds_more_than_100(int asked, int size) =>
        new Paging(1, asked).Size.Should().Be(size);
}
