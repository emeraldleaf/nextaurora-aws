using System.Net;
using System.Net.Http.Json;
using AwesomeAssertions;
using Microsoft.Extensions.Logging;
using NextAurora.Catalog.Domain;
using NextAurora.Orders.Features;
using Npgsql;
using Xunit;

namespace NextAurora.Tests;

public sealed class OrderEndpointTests(StoreFixture store) : IClassFixture<StoreFixture>
{
    private const string Orders = "/api/v1/orders";

    private readonly string _customer = NewCustomer();

    [Fact]
    public async Task An_order_takes_the_stock_and_shows_up_in_the_customers_list()
    {
        var lamp = await store.AddProductAsync("Lamp", stock: 10);
        var chair = await store.AddProductAsync("Chair", stock: 5);
        var id = Guid.NewGuid();

        var order = await ReadAsync(await PlaceAsync(id, (lamp, 2), (chair, 1)));

        order.Id.Should().Be(id);
        order.Total.Should().Be(3 * 9.99m);
        order.Currency.Should().Be("USD");
        order.Lines.Select(l => (l.ProductName, l.Quantity, l.UnitPrice)).Should().Equal(("Chair", 1, 9.99m), ("Lamp", 2, 9.99m));
        (await store.GetStockAsync(lamp.Id)).Should().Be(8);
        (await store.GetStockAsync(chair.Id)).Should().Be(4);
        (await ListAsync(_customer)).Should().ContainSingle().Which.Should().BeEquivalentTo(order, options => options
            // PostgreSQL keeps microseconds, and .NET counts in tenths of one.
            .Using<DateTime>(c => c.Subject.Should().BeCloseTo(c.Expectation, TimeSpan.FromMilliseconds(1))).WhenTypeIs<DateTime>());
    }

    [Fact]
    public async Task The_last_item_makes_the_product_unavailable()
    {
        var product = await store.AddProductAsync("Last one", stock: 1);

        (await PlaceAsync(Guid.NewGuid(), (product, 1))).StatusCode.Should().Be(HttpStatusCode.OK);

        var after = await store.Client.GetFromJsonAsync<Catalog.Features.ProductDto>($"/api/v1/products/{product.Id}");
        after!.IsAvailable.Should().BeFalse();
        after.StockQuantity.Should().Be(0);
    }

    [Fact]
    public async Task If_one_product_is_short_nothing_is_ordered_or_taken()
    {
        var plenty = await store.AddProductAsync("Plenty", stock: 10);
        var short1 = await store.AddProductAsync("Short", stock: 1);

        (await PlaceAsync(Guid.NewGuid(), (plenty, 1), (short1, 2))).StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await SendAsync(_customer, Guid.NewGuid(), [new(plenty.Id, 1), new(Guid.NewGuid(), 1)])).StatusCode.Should().Be(HttpStatusCode.Conflict);

        (await store.GetStockAsync(plenty.Id)).Should().Be(10);
        (await store.GetStockAsync(short1.Id)).Should().Be(1);
        (await ListAsync(_customer)).Should().BeEmpty();
    }

    [Fact]
    public async Task Products_in_two_currencies_cannot_share_an_order()
    {
        var dollars = await store.AddProductAsync("Dollars");
        var euros = await store.AddProductAsync("Euros", currency: "EUR");

        (await PlaceAsync(Guid.NewGuid(), (dollars, 1), (euros, 1))).StatusCode.Should().Be(HttpStatusCode.Conflict);

        (await store.GetStockAsync(dollars.Id)).Should().Be(10);
    }

    // Lambda answers customers from several copies of the app, which share nothing but the database. So this race and
    // the two with the same order run against two copies.
    [Fact]
    public async Task Customers_racing_for_the_last_items_never_get_more_than_there_are()
    {
        await using var secondCopy = new ApiFactory(store.ConnectionString);
        HttpClient[] copies = [store.Client, secondCopy.CreateClient()];
        var product = await store.AddProductAsync("Rare", stock: 12);

        var answers = await Task.WhenAll(Enumerable.Range(0, 32).Select(i =>
            SendAsync(NewCustomer(), Guid.NewGuid(), new PlaceOrderRequest([new(product.Id, 1)]), copies[i % 2])));

        answers.Count(a => a.StatusCode == HttpStatusCode.OK).Should().Be(12);
        answers.Count(a => a.StatusCode == HttpStatusCode.Conflict).Should().Be(20);
        (await store.GetStockAsync(product.Id)).Should().Be(0);
    }

    [Fact]
    public async Task One_customer_cannot_take_everything()
    {
        const int limit = PlaceOrderRequest.MaxPerCustomer;
        var product = await store.AddProductAsync("Popular", stock: 20);
        var other = await store.AddProductAsync("Something else", stock: 20);
        var id = Guid.NewGuid();
        await ReadAsync(await PlaceAsync(id, (product, limit - 1)));
        await ReadAsync(await PlaceAsync(Guid.NewGuid(), (product, 1)));

        var refused = await PlaceAsync(Guid.NewGuid(), (other, 1), (product, 1));

        refused.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await refused.Content.ReadAsStringAsync()).Should().Contain("Popular");
        (await store.GetStockAsync(product.Id)).Should().Be(20 - limit);
        (await store.GetStockAsync(other.Id)).Should().Be(20);

        // A repeated click still gets its order. Other products and other customers are not affected.
        await ReadAsync(await PlaceAsync(id, (product, limit - 1)));
        await ReadAsync(await PlaceAsync(Guid.NewGuid(), (other, 1)));
        await ReadAsync(await SendAsync(NewCustomer(), Guid.NewGuid(), [new(product.Id, limit)]));

        // Cancelling makes room again.
        await ReadAsync(await CancelAsync(_customer, id));
        await ReadAsync(await PlaceAsync(Guid.NewGuid(), (product, limit - 1)));
    }

    [Fact]
    public async Task Many_orders_at_once_do_not_get_around_the_limit()
    {
        var product = await store.AddProductAsync("Grabbed", stock: 20);

        var answers = await Task.WhenAll(Enumerable.Range(0, 12).Select(_ => PlaceAsync(Guid.NewGuid(), (product, 1))));

        answers.Count(a => a.StatusCode == HttpStatusCode.OK).Should().Be(PlaceOrderRequest.MaxPerCustomer);
        answers.Count(a => a.StatusCode == HttpStatusCode.Conflict).Should().Be(12 - PlaceOrderRequest.MaxPerCustomer);
        (await store.GetStockAsync(product.Id)).Should().Be(20 - PlaceOrderRequest.MaxPerCustomer);
    }

    [Fact]
    public async Task Orders_for_the_same_products_in_another_order_do_not_block_each_other()
    {
        var a = await store.AddProductAsync("First", stock: 100);
        var b = await store.AddProductAsync("Second", stock: 100);

        var answers = await Task.WhenAll(Enumerable.Range(0, 20).Select(i =>
            SendAsync(NewCustomer(), Guid.NewGuid(), i % 2 == 0 ? [new(a.Id, 1), new(b.Id, 1)] : [new(b.Id, 1), new(a.Id, 1)])));

        answers.Should().OnlyContain(r => r.StatusCode == HttpStatusCode.OK);
        (await store.GetStockAsync(a.Id)).Should().Be(80);
    }

    [Fact]
    public async Task Sending_an_order_again_returns_the_first_one()
    {
        var product = await store.AddProductAsync("Once", stock: 5);
        var id = Guid.NewGuid();
        var first = await ReadAsync(await PlaceAsync(id, (product, 2)));

        var again = await ReadAsync(await PlaceAsync(id, (product, 2)));

        again.Id.Should().Be(first.Id);
        again.PlacedAt.Should().BeCloseTo(first.PlacedAt, TimeSpan.FromMilliseconds(1));
        (await store.GetStockAsync(product.Id)).Should().Be(3);
    }

    // The order takes everything, so a copy that looked at the stock alone would say it is sold out.
    [Fact]
    public async Task The_same_order_sent_many_times_at_once_is_placed_once()
    {
        await using var secondCopy = new ApiFactory(store.ConnectionString);
        HttpClient[] copies = [store.Client, secondCopy.CreateClient()];
        var product = await store.AddProductAsync("Double click", stock: 1);
        var id = Guid.NewGuid();

        var answers = await Task.WhenAll(Enumerable.Range(0, 40).Select(i =>
            SendAsync(_customer, id, new PlaceOrderRequest([new(product.Id, 1)]), copies[i % 2])));

        answers.Should().OnlyContain(r => r.StatusCode == HttpStatusCode.OK);
        (await store.GetStockAsync(product.Id)).Should().Be(0);
        (await ListAsync(_customer)).Should().ContainSingle();
    }

    // Lambda drops idle connections without telling the app, so the next order starts on a dead one.
    [Fact]
    public async Task An_order_survives_a_dead_connection()
    {
        var product = await store.AddProductAsync("After a break", stock: 5);
        await ReadAsync(await PlaceAsync(Guid.NewGuid(), (product, 1)));

        await store.DropConnectionsAsync();
        var before = store.Log.Count();

        await ReadAsync(await PlaceAsync(Guid.NewGuid(), (product, 1)));
        (await store.GetStockAsync(product.Id)).Should().Be(3);

        // The log mentions the second try, and not as an error: the customer got the order.
        var log = store.Log.Skip(before).ToArray();
        log.Should().Contain(l => l.Message.Contains("will be retried", StringComparison.Ordinal));
        log.Should().OnlyContain(l => l.Level < LogLevel.Error);
    }

    // A function that freezes halfway through an order must not keep everyone else from the product.
    [Fact]
    public async Task An_order_does_not_wait_forever_for_a_frozen_one()
    {
        var product = await store.AddProductAsync("Frozen", stock: 5);
        await using var frozen = await store.Database.OpenConnectionAsync();
        await using var transaction = await frozen.BeginTransactionAsync();
        await using var take = new NpgsqlCommand("""UPDATE catalog."Products" SET "StockQuantity" = 0 WHERE "Id" = @id""", frozen, transaction);
        take.Parameters.AddWithValue("id", product.Id);
        await take.ExecuteNonQueryAsync();

        await ReadAsync(await PlaceAsync(Guid.NewGuid(), (product, 1)));

        // When it wakes up, it is too late to save anything.
        var wakeUp = async () => await transaction.CommitAsync();
        await wakeUp.Should().ThrowAsync<NpgsqlException>();
        (await store.GetStockAsync(product.Id)).Should().Be(4);
    }

    [Fact]
    public async Task An_ID_cannot_be_used_for_a_different_order()
    {
        var product = await store.AddProductAsync("Changed", stock: 5);
        var other = await store.AddProductAsync("Other", stock: 5);
        var id = Guid.NewGuid();
        await ReadAsync(await PlaceAsync(id, (product, 1)));

        (await PlaceAsync(id, (product, 2))).StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await PlaceAsync(id, (other, 1))).StatusCode.Should().Be(HttpStatusCode.Conflict);

        (await store.GetStockAsync(product.Id)).Should().Be(4);
        (await store.GetStockAsync(other.Id)).Should().Be(5);
    }

    [Fact]
    public async Task Different_orders_with_one_ID_at_once_leave_only_one()
    {
        var a = await store.AddProductAsync("Clash A", stock: 5);
        var b = await store.AddProductAsync("Clash B", stock: 5);
        var id = Guid.NewGuid();

        var answers = await Task.WhenAll(PlaceAsync(id, (a, 1)), PlaceAsync(id, (b, 1)));

        answers.Select(r => r.StatusCode).Should().BeEquivalentTo([HttpStatusCode.OK, HttpStatusCode.Conflict]);
        (await store.GetStockAsync(a.Id) + await store.GetStockAsync(b.Id)).Should().Be(9);
    }

    [Fact]
    public async Task Customers_cannot_see_each_others_orders()
    {
        var product = await store.AddProductAsync("Private");
        var id = Guid.NewGuid();
        await ReadAsync(await PlaceAsync(id, (product, 1)));
        var stranger = NewCustomer();

        (await ListAsync(stranger)).Should().BeEmpty();

        var answer = await SendAsync(stranger, id, [new(product.Id, 1)]);
        answer.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await answer.Content.ReadAsStringAsync()).Should().NotContain("Private");
    }

    [Fact]
    public async Task Nothing_works_without_a_customer()
    {
        var product = await store.AddProductAsync("Not for strangers");

        (await SendAsync(customer: null, Guid.NewGuid(), [new(product.Id, 1)])).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await store.Client.GetAsync(new Uri(Orders, UriKind.Relative))).StatusCode.Should().Be(HttpStatusCode.Unauthorized);
        (await CancelAsync(customer: null, Guid.NewGuid())).StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        (await store.GetStockAsync(product.Id)).Should().Be(10);
    }

    [Fact]
    public async Task A_price_or_customer_in_the_request_is_ignored()
    {
        var product = await store.AddProductAsync("Full price");
        var body = new
        {
            customerId = "someone-else",
            total = 0.01m,
            lines = new[] { new { productId = product.Id, quantity = 1, unitPrice = 0.01m, productName = "Cheap" } },
        };

        var order = await ReadAsync(await SendAsync(_customer, Guid.NewGuid(), body));

        order.Total.Should().Be(9.99m);
        order.Lines.Should().ContainSingle().Which.ProductName.Should().Be("Full price");
        (await ListAsync(_customer)).Should().ContainSingle();
    }

    [Fact]
    public async Task An_order_that_makes_no_sense_is_refused()
    {
        var id = Guid.NewGuid();
        PlaceOrderLine one = new(id, 1);

        PlaceOrderRequest[] requests =
        [
            new(Lines: null),
            new([]),
            new([null]),
            new([one with { Quantity = 0 }]),
            new([one with { Quantity = PlaceOrderRequest.MaxPerCustomer + 1 }]),
            new([one, one]),
            new([.. Enumerable.Range(0, PlaceOrderRequest.MaxLines + 1).Select(_ => new PlaceOrderLine(Guid.NewGuid(), 1))]),
        ];

        foreach (var request in requests)
        {
            (await SendAsync(_customer, id, request)).StatusCode.Should().Be(HttpStatusCode.BadRequest);
        }
    }

    [Fact]
    public async Task The_list_starts_with_the_newest_order()
    {
        var product = await store.AddProductAsync("Again");
        var first = await ReadAsync(await PlaceAsync(Guid.NewGuid(), (product, 1)));
        var second = await ReadAsync(await PlaceAsync(Guid.NewGuid(), (product, 1)));

        (await ListAsync(_customer)).Select(o => o.Id).Should().Equal(second.Id, first.Id);
    }

    // It counts towards the limit for its product, so a customer who cannot see it cannot do anything about it.
    [Fact]
    public async Task An_open_order_stays_in_the_list_however_many_were_cancelled_after_it()
    {
        var wanted = await store.AddProductAsync("Wanted", stock: 5);
        var other = await store.AddProductAsync("Changed my mind often", stock: 5);
        var open = await ReadAsync(await PlaceAsync(Guid.NewGuid(), (wanted, 5)));
        var cancelled = Enumerable.Range(0, GetOrdersHandler.MaxOrders).Select(_ => Guid.NewGuid()).ToList();
        foreach (var id in cancelled)
        {
            await ReadAsync(await PlaceAsync(id, (other, 1)));
            await ReadAsync(await CancelAsync(_customer, id));
        }

        var list = await ListAsync(_customer);

        // Newest first, and the one without a place is the cancelled order that is the oldest.
        list.Select(o => o.Id).Should().Equal([.. cancelled.Skip(1).Reverse(), open.Id]);
    }

    [Fact]
    public async Task Cancelling_puts_the_stock_back_on_sale_and_keeps_the_order_in_the_list()
    {
        var last = await store.AddProductAsync("Back again", stock: 1);
        var other = await store.AddProductAsync("Two of these", stock: 5);
        var id = Guid.NewGuid();
        (await ReadAsync(await PlaceAsync(id, (last, 1), (other, 2)))).CancelledAt.Should().BeNull();

        var cancelled = await ReadAsync(await CancelAsync(_customer, id));

        cancelled.CancelledAt.Should().BeCloseTo(DateTime.UtcNow, TimeSpan.FromMinutes(1));
        cancelled.Lines.Should().HaveCount(2);
        (await ListAsync(_customer)).Should().ContainSingle().Which.CancelledAt.Should().NotBeNull();
        (await store.GetStockAsync(other.Id)).Should().Be(5);
        var after = await store.Client.GetFromJsonAsync<Catalog.Features.ProductDto>($"/api/v1/products/{last.Id}");
        after!.StockQuantity.Should().Be(1);
        after.IsAvailable.Should().BeTrue();
    }

    [Fact]
    public async Task Cancelling_many_times_at_once_returns_the_stock_once()
    {
        await using var secondCopy = new ApiFactory(store.ConnectionString);
        HttpClient[] copies = [store.Client, secondCopy.CreateClient()];
        var product = await store.AddProductAsync("Impatient", stock: 5);
        var id = Guid.NewGuid();
        await ReadAsync(await PlaceAsync(id, (product, 2)));

        var answers = await Task.WhenAll(Enumerable.Range(0, 40).Select(i => CancelAsync(_customer, id, copies[i % 2])));
        var again = await ReadAsync(await CancelAsync(_customer, id));

        foreach (var answer in answers)
        {
            (await ReadAsync(answer)).CancelledAt.Should().BeCloseTo(again.CancelledAt!.Value, TimeSpan.FromMilliseconds(1));
        }
        (await store.GetStockAsync(product.Id)).Should().Be(5);
    }

    [Fact]
    public async Task Customers_cannot_cancel_each_others_orders()
    {
        var product = await store.AddProductAsync("Hands off", stock: 5);
        var id = Guid.NewGuid();
        await ReadAsync(await PlaceAsync(id, (product, 1)));

        // The same answer for both, so nobody can find out which orders exist.
        (await CancelAsync(NewCustomer(), id)).StatusCode.Should().Be(HttpStatusCode.NotFound);
        (await CancelAsync(_customer, Guid.NewGuid())).StatusCode.Should().Be(HttpStatusCode.NotFound);

        (await store.GetStockAsync(product.Id)).Should().Be(4);
        (await ListAsync(_customer)).Should().ContainSingle().Which.CancelledAt.Should().BeNull();
    }

    [Fact]
    public async Task A_caller_who_does_not_ask_for_JSON_is_still_refused_and_not_failed()
    {
        var product = await store.AddProductAsync("Sold out", stock: 0);
        using var request = new HttpRequestMessage(HttpMethod.Put, new Uri($"/api/v1/orders/{Guid.NewGuid()}", UriKind.Relative))
        {
            Content = JsonContent.Create(new { lines = new[] { new { productId = product.Id, quantity = 1 } } }),
        };
        request.Headers.Add(ApiFactory.CustomerHeader, _customer);
        request.Headers.Add("Accept", "text/html");

        var response = await store.Client.SendAsync(request);

        response.StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await response.Content.ReadAsStringAsync()).Should().Contain("no longer available");
    }

    // The first answer got lost, the customer cancelled the order from the list, and then clicked again.
    [Fact]
    public async Task A_late_copy_of_a_cancelled_order_does_not_bring_it_back()
    {
        var product = await store.AddProductAsync("Too late", stock: 5);
        var id = Guid.NewGuid();
        await ReadAsync(await PlaceAsync(id, (product, 1)));
        await ReadAsync(await CancelAsync(_customer, id));

        (await PlaceAsync(id, (product, 1))).StatusCode.Should().Be(HttpStatusCode.Conflict);

        (await store.GetStockAsync(product.Id)).Should().Be(5);
        (await ListAsync(_customer)).Should().ContainSingle().Which.CancelledAt.Should().NotBeNull();
    }

    [Fact]
    public async Task The_log_says_what_happened_to_an_order()
    {
        var product = await store.AddProductAsync("Logged", stock: 2);
        var (id, refused) = (Guid.NewGuid(), Guid.NewGuid());

        await ReadAsync(await PlaceAsync(id, (product, 2)));
        await ReadAsync(await PlaceAsync(id, (product, 2)));
        await PlaceAsync(refused, (product, 1));
        await ReadAsync(await CancelAsync(_customer, id));
        await ReadAsync(await CancelAsync(_customer, id));

        store.Log.Select(l => l.Message).Where(m => m.Contains($"{id}", StringComparison.Ordinal) && m.StartsWith("Order ", StringComparison.Ordinal))
            .Should().Equal($"Order placed: {id} for 19.98 USD", $"Order repeated: {id} was already placed, so nothing changed", $"Order cancelled: {id}");
        // Refused is not broken: one line without a stack trace, and no error that somebody would look into.
        var line = store.Log.Should().ContainSingle(l => l.Message.StartsWith($"Order refused: {refused} because: ", StringComparison.Ordinal)).Subject;
        line.Level.Should().Be(LogLevel.Information);
        line.Exception.Should().BeNull();
        store.Log.Should().NotContain(l => l.Level >= LogLevel.Error && string.Equals(l.RequestId, line.RequestId, StringComparison.Ordinal));
        // The customer's random ID belongs to the session around every line, where a search finds it. Not in the text.
        store.Log.Should().NotContain(l => l.Message.Contains(_customer, StringComparison.Ordinal));
    }

    [Fact]
    public async Task Cancelling_and_ordering_the_same_products_at_once_do_not_block_each_other()
    {
        var a = await store.AddProductAsync("Coming", stock: 50);
        var b = await store.AddProductAsync("Going", stock: 50);
        var orders = Enumerable.Range(0, 10).Select(_ => (Id: Guid.NewGuid(), Customer: NewCustomer())).ToArray();
        foreach (var (id, customer) in orders)
        {
            await ReadAsync(await SendAsync(customer, id, [new(a.Id, 1), new(b.Id, 1)]));
        }

        var answers = await Task.WhenAll(orders.SelectMany(o => new[]
        {
            CancelAsync(o.Customer, o.Id),
            SendAsync(o.Customer, Guid.NewGuid(), [new(b.Id, 1), new(a.Id, 1)]),
        }));

        answers.Should().OnlyContain(r => r.StatusCode == HttpStatusCode.OK);
        (await store.GetStockAsync(a.Id)).Should().Be(40);
        (await store.GetStockAsync(b.Id)).Should().Be(40);
    }

    [Fact]
    public async Task A_cancellation_survives_a_dead_connection()
    {
        var product = await store.AddProductAsync("Changed my mind", stock: 5);
        var id = Guid.NewGuid();
        await ReadAsync(await PlaceAsync(id, (product, 1)));

        await store.DropConnectionsAsync();

        await ReadAsync(await CancelAsync(_customer, id));
        (await store.GetStockAsync(product.Id)).Should().Be(5);
    }

    private static string NewCustomer() => Guid.NewGuid().ToString();

    private Task<HttpResponseMessage> PlaceAsync(Guid id, params (Product Product, int Quantity)[] lines) =>
        SendAsync(_customer, id, [.. lines.Select(l => new PlaceOrderLine(l.Product.Id, l.Quantity))]);

    private Task<HttpResponseMessage> SendAsync(string? customer, Guid id, PlaceOrderLine[] lines) =>
        SendAsync(customer, id, new PlaceOrderRequest(lines));

    private async Task<HttpResponseMessage> SendAsync<T>(string? customer, Guid id, T body, HttpClient? copy = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Put, new Uri($"{Orders}/{id}", UriKind.Relative)) { Content = JsonContent.Create(body) };
        request.Headers.Add(ApiFactory.CustomerHeader, customer ?? "");
        return await (copy ?? store.Client).SendAsync(request);
    }

    private async Task<HttpResponseMessage> CancelAsync(string? customer, Guid id, HttpClient? copy = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri($"{Orders}/{id}/cancel", UriKind.Relative));
        request.Headers.Add(ApiFactory.CustomerHeader, customer ?? "");
        return await (copy ?? store.Client).SendAsync(request);
    }

    private async Task<List<OrderDto>> ListAsync(string customer)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(Orders, UriKind.Relative));
        request.Headers.Add(ApiFactory.CustomerHeader, customer);
        using var response = await store.Client.SendAsync(request);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return (await response.Content.ReadFromJsonAsync<List<OrderDto>>())!;
    }

    private static async Task<OrderDto> ReadAsync(HttpResponseMessage response)
    {
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return (await response.Content.ReadFromJsonAsync<OrderDto>())!;
    }
}
