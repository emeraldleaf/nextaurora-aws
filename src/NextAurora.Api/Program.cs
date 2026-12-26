using System.Diagnostics;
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

app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.MapModules();

// Only on a developer's machine. On AWS, the deployment invokes MigrateFunction.
if (app.Environment.IsDevelopment())
{
    await app.Services.MigrateModulesAsync();
}

await app.RunAsync();
