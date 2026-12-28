using System.Net;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text;
using AwesomeAssertions;
using Microsoft.Extensions.Logging;
using NextAurora.Catalog.Features;
using Xunit;

namespace NextAurora.Tests;

[Collection(TracingTests.OneAtATime)]
public sealed class ProductEndpointTests(StoreFixture store) : IClassFixture<StoreFixture>
{
    private const string Products = "/api/v1/products";

    [Fact]
    public async Task List_returns_the_seeded_catalog_in_order()
    {
        var products = await GetAsync(Products);

        products.Should().HaveCountGreaterThanOrEqualTo(7).And.BeInAscendingOrder(p => p.Id);
        products.Should().OnlyContain(p => p.Category.Length > 0);
    }

    [Fact]
    public async Task Pages_do_not_overlap()
    {
        var first = await GetAsync($"{Products}?page=1&pageSize=3");
        var second = await GetAsync($"{Products}?page=2&pageSize=3");

        first.Should().HaveCount(3);
        second.Should().HaveCount(3);
        second.Select(p => p.Id).Should().NotIntersectWith(first.Select(p => p.Id));
    }

    [Theory]
    [InlineData("page=-5")]
    [InlineData("pageSize=0")]
    [InlineData("pageSize=5000")]
    public async Task Out_of_range_paging_falls_back_to_defaults(string query) =>
        (await GetAsync($"{Products}?{query}")).Should().NotBeEmpty();

    [Fact]
    public async Task A_page_number_that_would_overflow_returns_nothing()
    {
        (await GetAsync($"{Products}?page={int.MaxValue}&pageSize=100")).Should().BeEmpty();
    }

    // By default, .NET throws on a developer's machine where it answers 400 on AWS.
    [Theory]
    [InlineData("Testing")]
    [InlineData("Development")]
    public async Task A_request_that_cannot_be_read_is_the_callers_mistake_everywhere(string environment)
    {
        // In Development the API migrates its own database when it starts, so it needs the user that may.
        await using var api = new ApiFactory(store.OwnerConnectionString, environment);
        using var client = api.CreateClient();
        using var broken = new StringContent("{nope", Encoding.UTF8, "application/json");

        (await client.GetAsync(new Uri($"{Products}?page=abc", UriKind.Relative))).StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await client.PutAsync(new Uri($"/api/v1/orders/{Guid.NewGuid()}", UriKind.Relative), broken)).StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Get_returns_the_product_with_its_category_name()
    {
        var added = await store.AddProductAsync("Widget", "Hardware");

        var product = await store.Client.GetFromJsonAsync<ProductDto>($"{Products}/{added.Id}");

        product!.Name.Should().Be("Widget");
        product.Category.Should().Be("Hardware");
        product.Price.Should().Be(9.99m);
    }

    [Fact]
    public async Task Get_returns_404_for_an_unknown_product()
    {
        var id = Guid.NewGuid();

        var response = await store.Client.GetAsync(new Uri($"{Products}/{id}", UriKind.Relative));

        response.StatusCode.Should().Be(HttpStatusCode.NotFound);
        var line = store.Log.Should().ContainSingle(l => l.Message.Contains($"{id}", StringComparison.Ordinal) && l.Category.StartsWith("NextAurora", StringComparison.Ordinal)).Subject;
        line.Message.Should().Be($"Product not found: {id}");
        line.Level.Should().Be(LogLevel.Information);
    }

    // It is an exception in the code, but nothing failed, so it must not look like a failure in X-Ray.
    [Fact]
    public async Task An_unknown_product_is_no_failure_in_the_trace()
    {
        using var collector = new UdpClient(new IPEndPoint(IPAddress.Loopback, 0));
        await using var factory = new ApiFactory(store.ConnectionString, traceCollector: collector.Client.LocalEndPoint!.ToString());
        using var client = factory.CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri($"{Products}/{Guid.NewGuid()}", UriKind.Relative));
        request.Headers.Add("traceparent", "00-5759e988bd862e3fe1be46a994272793-53995c3f42cd8ad8-01");

        (await client.SendAsync(request)).StatusCode.Should().Be(HttpStatusCode.NotFound);

        // The query comes first, and the request that it belongs to last.
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        string trace;
        do trace = TracingTests.Read(await collector.ReceiveAsync(timeout.Token));
        while (!trace.Contains("GET /api/v1/products/{id:guid}", StringComparison.Ordinal));
        trace.Should().NotContain("exception.stacktrace");
    }

    [Fact]
    public async Task Search_ignores_case()
    {
        var added = await store.AddProductAsync("MixedCaseGadget");

        (await SearchAsync("mixedcasegadget")).Should().ContainSingle(p => p.Id == added.Id);
    }

    [Fact]
    public async Task Search_treats_wildcards_as_ordinary_characters()
    {
        var added = await store.AddProductAsync(@"100%_cotton\linen");

        // Unescaped, each of these would match every product or the wrong ones.
        foreach (var query in new[] { "%", "_", @"\", "100%_cotton", @"cotton\linen" })
        {
            (await SearchAsync(query)).Should().ContainSingle(because: "only one name contains {0}", query)
                .Which.Id.Should().Be(added.Id);
        }
    }

    [Fact]
    public async Task Search_rejects_an_overlong_query()
    {
        var query = new string('a', SearchProductsHandler.MaxQueryLength + 1);

        var response = await store.Client.GetAsync(new Uri($"{Products}/search?query={query}", UriKind.Relative));

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Search_rejects_a_null_character()
    {
        var response = await store.Client.GetAsync(new Uri($"{Products}/search?query=lap%00top", UriKind.Relative));

        response.StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    private Task<List<ProductDto>> SearchAsync(string query) =>
        GetAsync($"{Products}/search?query={Uri.EscapeDataString(query)}");

    private async Task<List<ProductDto>> GetAsync(string url) =>
        (await store.Client.GetFromJsonAsync<List<ProductDto>>(url))!;
}
