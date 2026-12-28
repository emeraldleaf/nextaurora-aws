using System.Globalization;
using System.Security.Claims;
using NextAurora.Api;

var builder = WebApplication.CreateBuilder(args);

// Inside Lambda this swaps Kestrel for the Lambda runtime. Everywhere else it does nothing.
builder.Services.AddAWSLambdaHosting(LambdaEventSource.HttpApi, options =>
    options.PostMarshallRequestFeature = (features, request, _) =>
    {
        RequestId.UseApiGatewayId(features, request);
        Tracing.ContinueLambdasTrace(features, Environment.GetEnvironmentVariable("_X_AMZN_TRACE_ID"));
    });
builder.Services.AddTracing(builder.Configuration);

// An error tells the caller which request it was, and nothing about why. The log has the rest, under the
// same ID. The default is a trace ID, which would be one more ID to match.
builder.Services.AddProblemDetails(options => options.CustomizeProblemDetails = context =>
{
    context.ProblemDetails.Extensions.Remove("traceId");
    context.ProblemDetails.Extensions["requestId"] = context.HttpContext.TraceIdentifier;
});
builder.Logging.Configure(options => options.ActivityTrackingOptions = ActivityTrackingOptions.None);

// A request that cannot be read, such as ?page=abc, is the caller's mistake: a 400. On a developer's machine
// .NET would throw instead, and the handler below would turn that into a 500 that AWS never gives.
builder.Services.Configure<RouteHandlerOptions>(options => options.ThrowOnBadRequest = false);

builder.Services.AddModules(builder.Configuration);

var app = builder.Build();

// On AWS, API Gateway checks who is calling and passes it on. There is no API Gateway on a developer's
// machine, so there every request comes from one made-up customer.
if (app.Environment.IsDevelopment())
{
    var signedInAt = DateTimeOffset.UtcNow.ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture);
    app.Use((context, next) =>
    {
        context.User = new ClaimsPrincipal(new ClaimsIdentity(
            [new Claim("sub", "local-customer"), new Claim("auth_time", signedInAt)], "Development"));
        return next(context);
    });
}

app.UseCustomerSession();

// The one place that catches every exception nobody else did. It writes it to the log with its stack
// trace, and answers 500, which sets off the alarm. So code below this only catches what it can do
// something about, such as trying again. Catching more would log an error twice, or hide it.
app.UseExceptionHandler();
app.UseStatusCodePages();

app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.MapSessionEvents();
app.MapModules();

// Only on a developer's machine. On AWS, the deployment invokes MigrateFunction.
if (app.Environment.IsDevelopment())
{
    await app.Services.MigrateModulesAsync();
}

await app.RunAsync();
