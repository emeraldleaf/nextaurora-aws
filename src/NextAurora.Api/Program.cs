using System.Diagnostics;
using NextAurora.Catalog;

var builder = WebApplication.CreateBuilder(args);

// Inside Lambda this swaps Kestrel for the Lambda runtime. Everywhere else it does nothing.
builder.Services.AddAWSLambdaHosting(LambdaEventSource.HttpApi);

// Give callers only the trace ID. The default also reveals the ID of the internal span.
builder.Services.AddProblemDetails(options => options.CustomizeProblemDetails = context =>
    context.ProblemDetails.Extensions["traceId"] = Activity.Current?.TraceId.ToString());
builder.Services.AddCatalogModule(builder.Configuration);

var app = builder.Build();

app.UseExceptionHandler();
app.UseStatusCodePages();

app.MapGet("/health", () => Results.Ok(new { status = "ok" }));
app.MapCatalogModule();

// Only on a developer's machine. On AWS, migrations are their own deploy step.
if (app.Environment.IsDevelopment())
{
    await app.Services.MigrateCatalogAsync();
}

await app.RunAsync();
