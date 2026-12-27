using System.Diagnostics;
using System.Security.Claims;
using NextAurora.Api;

var builder = WebApplication.CreateBuilder(args);

// Inside Lambda this swaps Kestrel for the Lambda runtime. Everywhere else it does nothing.
builder.Services.AddAWSLambdaHosting(LambdaEventSource.HttpApi);

// Give callers only the trace ID. The default also reveals the ID of the internal span.
builder.Services.AddProblemDetails(options => options.CustomizeProblemDetails = context =>
    context.ProblemDetails.Extensions["traceId"] = Activity.Current?.TraceId.ToString());
builder.Services.AddModules(builder.Configuration);

var app = builder.Build();

app.UseExceptionHandler();
app.UseStatusCodePages();

// On AWS, API Gateway checks who is calling and passes it on. There is no API Gateway on a developer's
// machine, so there every request comes from one made-up customer.
if (app.Environment.IsDevelopment())
{
    app.Use((context, next) =>
    {
        context.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("sub", "local-customer")], "Development"));
        return next(context);
    });
}

app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.MapModules();

// Only on a developer's machine. On AWS, the deployment invokes MigrateFunction.
if (app.Environment.IsDevelopment())
{
    await app.Services.MigrateModulesAsync();
}

await app.RunAsync();
