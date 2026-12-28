using System.Data.Common;
using System.Diagnostics;
using System.Net;
using System.Net.Http.Json;
using AwesomeAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using NextAurora.Orders.Data;
using NextAurora.Orders.Features;
using Npgsql;
using Xunit;

namespace NextAurora.Tests;

/// <summary>
/// A connection can die at any moment, also halfway through an order. The customer must get their order, once.
/// </summary>
public sealed class DeadConnectionTests(StoreFixture store) : IClassFixture<StoreFixture>
{
    private readonly string _customer = Guid.NewGuid().ToString();

    // Nothing says that the connection is dead: the query simply gets no answer.
    [Fact]
    public async Task A_connection_that_went_silent_leaves_enough_time_for_a_second_try()
    {
        await using var network = new SilentNetwork(store.ConnectionString);
        await using var api = new ApiFactory(network.ConnectionString);
        var product = await store.AddProductAsync("After a long break", stock: 5);
        await PlaceAsync(api, Guid.NewGuid(), product.Id);

        await network.GoSilentAsync();
        var watch = Stopwatch.StartNew();
        await PlaceAsync(api, Guid.NewGuid(), product.Id);

        // The function has ten seconds, and on AWS the second try also has to fetch the password again.
        watch.Elapsed.Should().BeGreaterThan(TimeSpan.FromSeconds(4)).And.BeLessThan(TimeSpan.FromSeconds(6));
        (await store.GetStockAsync(product.Id)).Should().Be(3);
    }

    // The second try starts from the database and not from what the first one left in memory. After a commit,
    // nobody told the app that the order was saved, so it has to find that out by itself.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task An_order_is_placed_once_when_the_connection_dies_halfway(bool afterCommit)
    {
        var fault = new DiesOnce(afterCommit);
        await using var api = Breaking(fault);
        var product = await store.AddProductAsync("Halfway", stock: 5);

        await PlaceAsync(api, Guid.NewGuid(), product.Id);

        fault.HasHappened.Should().BeTrue();
        (await store.GetStockAsync(product.Id)).Should().Be(4);
        (await ListAsync(api)).Should().ContainSingle();
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task An_order_is_cancelled_once_when_the_connection_dies_halfway(bool afterCommit)
    {
        var product = await store.AddProductAsync("Halfway back", stock: 5);
        var id = Guid.NewGuid();
        await using (var working = new ApiFactory(store.ConnectionString)) await PlaceAsync(working, id, product.Id);
        var fault = new DiesOnce(afterCommit);
        await using var api = Breaking(fault);

        await SendAsync(api, HttpMethod.Post, $"/api/v1/orders/{id}/cancel");

        fault.HasHappened.Should().BeTrue();
        (await store.GetStockAsync(product.Id)).Should().Be(5);
        (await ListAsync(api)).Should().ContainSingle().Which.CancelledAt.Should().NotBeNull();
    }

    private ApiFactory Breaking(DiesOnce fault) => new(store.ConnectionString, change: services =>
        services.ConfigureDbContext<OrdersDbContext>(options => options.AddInterceptors(fault)));

    private Task<HttpResponseMessage> PlaceAsync(ApiFactory api, Guid id, Guid productId) =>
        SendAsync(api, HttpMethod.Put, $"/api/v1/orders/{id}", new PlaceOrderRequest([new(productId, 1)]));

    private async Task<List<OrderDto>> ListAsync(ApiFactory api)
    {
        using var response = await SendAsync(api, HttpMethod.Get, "/api/v1/orders");
        return (await response.Content.ReadFromJsonAsync<List<OrderDto>>())!;
    }

    private async Task<HttpResponseMessage> SendAsync(ApiFactory api, HttpMethod method, string path, PlaceOrderRequest? body = null)
    {
        using var client = api.CreateClient();
        using var request = new HttpRequestMessage(method, new Uri(path, UriKind.Relative)) { Content = body is null ? null : JsonContent.Create(body) };
        request.Headers.Add(ApiFactory.CustomerHeader, _customer);
        var response = await client.SendAsync(request);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return response;
    }

    /// <summary>The network fails once: just before the order is written, or just after it is saved.</summary>
    private sealed class DiesOnce(bool afterCommit) : ISaveChangesInterceptor, IDbTransactionInterceptor
    {
        public bool HasHappened { get; private set; }

        public ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            Die(when: !afterCommit);
            return ValueTask.FromResult(result);
        }

        public Task TransactionCommittedAsync(DbTransaction transaction, TransactionEndEventData eventData, CancellationToken cancellationToken = default)
        {
            Die(when: afterCommit);
            return Task.CompletedTask;
        }

        private void Die(bool when)
        {
            if (!when || HasHappened) return;
            HasHappened = true;
            throw new NpgsqlException("The network is gone.", new IOException());
        }
    }
}
