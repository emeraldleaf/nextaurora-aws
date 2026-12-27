using System.Security.Claims;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using NextAurora.Orders.Data;
using NextAurora.Orders.Features;
using Npgsql;

namespace NextAurora.Orders;

/// <summary>The module's front door, and its only public type.</summary>
public static class OrdersModule
{
    // Cognito's permanent ID for a customer. An email address can change, and this cannot.
    private const string CustomerIdClaim = "sub";

    public static IServiceCollection AddOrdersModule(this IServiceCollection services)
    {
        services.AddDbContext<OrdersDbContext>((provider, options) => OrdersDbContext.Configure(
            options, provider.GetRequiredService<NpgsqlDataSource>()));

        services.AddScoped<PlaceOrderHandler>();
        services.AddScoped<CancelOrderHandler>();
        services.AddScoped<GetOrdersHandler>();
        return services;
    }

    public static IEndpointRouteBuilder MapOrdersModule(this IEndpointRouteBuilder app)
    {
        var orders = app.MapGroup("/api/v1/orders");

        // API Gateway already refuses a request without a valid token. This covers a route that was
        // added there without that check.
        orders.AddEndpointFilter(async (context, next) =>
            string.IsNullOrEmpty(context.HttpContext.User.FindFirstValue(CustomerIdClaim)) ? Results.Unauthorized() : await next(context));

        orders.MapGet("/", async (ClaimsPrincipal user, GetOrdersHandler handler, CancellationToken ct) =>
            Results.Ok(await handler.HandleAsync(user.FindFirstValue(CustomerIdClaim)!, ct)));

        // The browser makes up the ID, so sending the same order again cannot place a second one.
        orders.MapPut("/{id:guid}", async (Guid id, PlaceOrderRequest request, ClaimsPrincipal user, PlaceOrderHandler handler, CancellationToken ct) =>
        {
            if (request.FindProblem() is { } problem)
            {
                return Results.Problem(problem, statusCode: StatusCodes.Status400BadRequest);
            }

            var result = await handler.HandleAsync(id, user.FindFirstValue(CustomerIdClaim)!, request, ct);
            return result.Order is { } order
                ? Results.Ok(order)
                : Results.Problem(result.Conflict, statusCode: StatusCodes.Status409Conflict);
        });

        // Another customer's order gets the same answer as one that does not exist.
        orders.MapPost("/{id:guid}/cancel", async (Guid id, ClaimsPrincipal user, CancelOrderHandler handler, CancellationToken ct) =>
            await handler.HandleAsync(id, user.FindFirstValue(CustomerIdClaim)!, ct) is { } order ? Results.Ok(order) : Results.NotFound());

        return app;
    }

    public static async Task MigrateOrdersAsync(this IServiceProvider services, CancellationToken ct = default)
    {
        await using var scope = services.CreateAsyncScope();
        var database = scope.ServiceProvider.GetRequiredService<OrdersDbContext>().Database;

        // The connection string's limit suits a web request. Building an index can take far longer.
        database.SetCommandTimeout(TimeSpan.FromSeconds(100));
        await database.MigrateAsync(ct);
    }
}
