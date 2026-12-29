# How the store tells you what happened

A customer calls: "I tried to order, and it did not work." This page shows how the code makes sure that you can find out what happened, and why it is built this way. For what to do when an alarm arrives, see [When something goes wrong](operations.md).

| Question | What answers it | Code |
| --- | --- | --- |
| What happened to this request? | [One ID](#one-id-for-each-request) on every log line, in the answer and on the customer's screen | [RequestId.cs](../src/NextAurora.Api/RequestId.cs) |
| What went wrong in the code? | [One place](#errors-are-handled-in-one-place) that handles every exception and logs it once | [GlobalExceptionHandler.cs](../src/NextAurora.Api/GlobalExceptionHandler.cs) |
| What did this customer go through? | [Their session](#a-customers-session), from signing in to signing out | [CustomerSession.cs](../src/NextAurora.Api/CustomerSession.cs), [RequestLogging.cs](../src/NextAurora.Api/RequestLogging.cs) |
| Where did the time go? | [A trace](#how-a-request-gets-to-x-ray) in AWS X-Ray, as a timeline | [Tracing.cs](../src/NextAurora.Api/Tracing.cs) |
| Does somebody have to look? | No. [An alarm](#somebody-hears-about-it) emails the owner | [alarm](../infra/app/modules/alarm/main.tf) |

```mermaid
flowchart LR
    browser([Browser]) -->|"requests, and what<br/>only the browser knows"| gateway[API Gateway]
    gateway -->|"the request's ID and<br/>the checked token"| api[API function]
    gateway -->|one line for each request| gatewayLog[(API Gateway's log)]
    gateway -->|counts the 5xx answers| alarm[Alarm]
    api -->|JSON lines on the console| appLog[(App's log)]
    api -->|timelines of<br/>some requests| xray[(X-Ray)]
    appLog --> dashboard[Dashboard]
    gatewayLog -->|when no code ran| owner
    alarm -->|email with a link| owner([Owner])
    owner --> dashboard
    owner -->|"search by Error ID<br/>or session"| xray
```

## Every log line is JSON

A log message looks like text, but each value also becomes a field of its own. .NET writes the code for it when the app is built, so a misspelled field stops the build:

```csharp
[LoggerMessage(LogLevel.Information, "Order placed: {OrderId} for {Total} {Currency}")]
private partial void LogPlaced(Guid orderId, decimal total, string currency);
```

The app writes to the console, and Lambda sends that to CloudWatch. So there is no logging library, no network call, and nothing that can get lost when Lambda pauses the app. This is a real line, from an order by a made-up customer. In the log, it is all on one line:

```json
{
  "EventId": 1802955756,
  "LogLevel": "Information",
  "Category": "NextAurora.Orders.Features.PlaceOrderHandler",
  "Message": "Order placed: 4221b009-30ec-42b1-8128-f05b58afc54e for 398.00 USD",
  "State": {
    "OrderId": "4221b009-30ec-42b1-8128-f05b58afc54e",
    "Total": 398.00,
    "Currency": "USD",
    "{OriginalFormat}": "Order placed: {OrderId} for {Total} {Currency}"
  },
  "Scopes": [
    {
      "Message": "RequestPath:/api/v1/orders/4221b009-30ec-42b1-8128-f05b58afc54e RequestId:JEgLqipKiYcEMLQ=",
      "RequestId": "JEgLqipKiYcEMLQ=",
      "RequestPath": "/api/v1/orders/4221b009-30ec-42b1-8128-f05b58afc54e"
    },
    {
      "Message": "Customer 3f2a91c0-0000-0000-0000-000000000001 in session 20261227T153012Z-3f2a91c0",
      "CustomerId": "3f2a91c0-0000-0000-0000-000000000001",
      "SessionId": "20261227T153012Z-3f2a91c0",
      "{OriginalFormat}": "Customer {CustomerId} in session {SessionId}"
    }
  ]
}
```

`Scopes` is what the app puts next to every line of a request, without the code that logs having to know about it. The first one is the request, and the second is the customer's session. Queries read them as `Scopes.0.RequestId` and `Scopes.1.SessionId`.

**Why not Serilog?** Its strength is sending logs to many places. Here there is one, and .NET writes this format itself.

## One ID for each request

API Gateway gives every request an ID before any of our code runs. The app takes that one over, and does not make up a second:

```csharp
public static void UseApiGatewayId(IHttpRequestFeature features, object request)
{
    if (features is IHttpRequestIdentifierFeature identifier
        && request is APIGatewayHttpApiV2ProxyRequest { RequestContext.RequestId: { Length: > 0 } id })
    {
        identifier.TraceIdentifier = id;
    }
}
```

The store shows it when something fails on our side, as **Error ID**. It reads the ID from a header that API Gateway adds, so it is also there when the app crashed and could not answer:

```ts
throw new ApiError(response.status, problem?.detail, response.headers.get('apigw-requestid') ?? undefined)
```

So one search with the ID from a customer's screen finds everything in both logs.

## Errors are handled in one place

Code that cannot go on throws an exception. One class, [GlobalExceptionHandler.cs](../src/NextAurora.Api/GlobalExceptionHandler.cs), decides what the caller gets and how serious it is, and logs it once. So there are few `try` and `catch` blocks in this code, on purpose.

**A customer asks for something that is not possible.** Each reason has an exception of its own, with the text that the customer reads:

```csharp
internal sealed class OutOfStockException(Guid orderId)
    : ConflictException("Order", orderId, "A product in this order is no longer available in that quantity.");
```

The code that notices it throws, and does not have to know about status codes. The transaction ends without a commit, so nothing has changed:

```csharp
if (products is null) throw new OutOfStockException(id);
```

**The code can repair it.** Only then is there a `catch`, and it names the one error it knows how to deal with. Everything else passes by:

```csharp
catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
{
    // Two orders with one ID at the same moment, for different products.
    throw new OrderIdTakenException(id, e);
}
```

A connection that breaks is also repaired. Entity Framework runs the whole transaction again, up to two more times.

**Anything else is a bug or an outage.** The handler tells the three apart by their type:

```csharp
var (status, detail) = exception switch
{
    ConflictException => (StatusCodes.Status409Conflict, exception.Message),
    NotFoundException => (StatusCodes.Status404NotFound, exception.Message),
    // A bug or an outage. Its message can give away how the store is built, so it stays in the log.
    _ => (StatusCodes.Status500InternalServerError, null),
};
```

| Exception | The caller gets | The log gets | Alarm |
| --- | --- | --- | --- |
| `ConflictException` | 409 and the reason | `Order refused: … because: …`, as information | No |
| `NotFoundException` | 404 | `Order not found: …`, as information | No |
| Any other | 500 and the request's ID | `PUT /api/v1/orders/… failed`, as an error, with the stack trace | Yes |

So a sold-out product does not look like a failure in the log or in X-Ray, and wakes nobody up. This is all the caller learns about a bug:

```json
{ "type": "https://tools.ietf.org/html/rfc9110#section-15.6.1", "title": "An error occurred while processing your request.", "status": 500, "requestId": "JEgLqipKiYcEMLQ=" }
```

**The order matters.** Three lines in `Program.cs` go around every request, and each one sees what the ones below it did:

```csharp
app.UseCustomerSession();
app.UseRequestLogging();
app.UseExceptionHandler();
```

The session comes first, so it is on every line, also on the one about an exception. The request's own line is written outside the exception handler, so it has the answer that the customer really got.

**What it costs.** An exception takes more time than returning a value: microseconds, in a request that spends milliseconds in the database. And a method's signature does not show that it can refuse. For that there is a comment on the method, and a test for each refusal.

**Why not a `try` in every method?** A `catch` that logs and throws again writes the same error at every level. One that logs and carries on hides it: the customer gets a wrong answer, and no alarm goes off.

**In the browser** it works the same way. [PageBoundary.tsx](../storefront/src/components/PageBoundary.tsx) catches what fails while a page is drawn, keeps the rest of the store on the screen, and reports it to the session below.

## A customer's session

This is the part for the phone call. What a signed-in customer does with their account and their orders is under one session ID, so the log reads as a story. This is a test run, with the newest line first, as on the dashboard:

| Session | What |
| --- | --- |
| 20261227T153012Z-3f2a91c0 | Customer signed out |
| 20261227T153012Z-3f2a91c0 | Customer saw an error: request JEg= answered 503 |
| 20261227T153012Z-3f2a91c0 | POST /api/v1/orders/971cf5f2-…/cancel answered 200 in 26 ms |
| 20261227T153012Z-3f2a91c0 | Order cancelled: 971cf5f2-… |
| 20261227T153012Z-3f2a91c0 | PUT /api/v1/orders/2692a532-… answered 409 in 14 ms |
| 20261227T153012Z-3f2a91c0 | Order refused: 2692a532-… because: You can have 5 of Wireless Headphones Pro at most, counting all your open orders. |
| 20261227T153012Z-3f2a91c0 | PUT /api/v1/orders/971cf5f2-… answered 200 in 160 ms |
| 20261227T153012Z-3f2a91c0 | Order placed: 971cf5f2-… for 398.00 USD |
| 20261227T153012Z-3f2a91c0 | GET /api/v1/orders answered 200 in 324 ms |
| 20261227T153012Z-3f2a91c0 | Customer signed in |

### Where the session ID comes from

It is the time of the sign-in and the first eight characters of the customer's ID. Sorting by it puts the newest session on top:

```csharp
$"{start:yyyyMMdd'T'HHmmss'Z'}-{customerId.AsSpan(0, 8)}"
```

**Who it is comes from the token**, which API Gateway has already checked (`sub`). The usual way is a random ID from the browser, but a browser can send any ID it likes. It cannot change a token, so nobody can write into somebody else's session.

**When it started is in the token too** (`auth_time`), but that alone is not enough. A renewed token keeps the time. A reload loses the tokens, and Cognito writes a new time into the next ones. The first version of this used only the token, and on the live store every reload became a session of its own. People reload when something fails, so that split the story just where it matters.

So the tab keeps the first time, and sends it along with the token:

```ts
return started === null ? authorization : { ...authorization, 'Session-Started': started }
```

The API uses it only when it is possible: not after the time in the token, and at most a day before it. A made-up time can only mix up that customer's own log.

```csharp
var start = ReadTime(context.Request.Headers[StartHeader].ToString()) is { } first
    && first <= signedIn && first >= signedIn.AddDays(-1) ? first : signedIn;
```

The tab already kept a mark that somebody was signed in, to sign them in again after a reload. The time takes its place, so the browser stores nothing more than before. It is gone when the customer signs out or closes the tab.

A few lines around every request put it on everything that is logged inside, also in the modules, which know nothing about sessions:

```csharp
using (BeginSession(logger, context.User.FindFirstValue("sub")!, sessionId))
{
    await next(context);
}
```

[RequestLogging.cs](../src/NextAurora.Api/RequestLogging.cs) then adds one line for each request of a signed-in customer, except for the events below: what they asked for, the answer, and how long it took. It never logs what was in the request.

### What only the browser knows

Signing in and out happens on Cognito's pages, so the API never sees it. An error that the customer sees may never have reached the app either. So the store reports these:

```ts
await fetch('/api/v1/session-events', {
  method: 'POST',
  headers: { ...(await signedInHeaders(getToken)), 'Content-Type': 'application/json' },
  body: JSON.stringify(event),
  // The browser still sends it when the page is on its way out, as it is after "Sign out".
  keepalive: true,
})
```

| Event | When |
| --- | --- |
| `signedIn` | The customer comes back from the sign-in page |
| `cameBack` | They loaded the page again, and Cognito still knew them |
| `sawError` | An Error ID was on the screen, or a page could not be drawn |
| `signedOut` | They clicked **Sign out**, in this tab or in another one |

The API accepts only these four, cuts the detail off after 300 characters, and takes the customer from the token and never from the message. If a report fails, the customer notices nothing.

### Find a customer's session

1. Ask for the Error ID or the order's number. Either one finds a line in the log, and that line has the `SessionId`.
2. Without them, open the user pool in the Cognito console and search for the customer's email address. Copy their user ID, the `sub`.
3. On the dashboard, paste it into **Customer or session ID** at the top. **Customer sessions** then shows only theirs.

For a list with one row for each session, run this in **Logs Insights** on `/aws/lambda/nextaurora-api`:

```
filter ispresent(Scopes.1.SessionId)
| fields strcontains(Message, "Order placed") as isOrder, strcontains(LogLevel, "Error") + strcontains(LogLevel, "Warning") as isProblem
| stats min(@timestamp) as firstLine, max(@timestamp) as lastLine, sum(isOrder) as orders, sum(isProblem) as problems by Scopes.1.SessionId, Scopes.1.CustomerId
| sort lastLine desc
```

### What it does not show

- **Visitors who are not signed in.** They have no session. API Gateway's log has their requests, with nothing that says who they are.
- **Two tabs as one session.** A new tab needs a sign-in of its own, so it is a session of its own, with the same customer ID. Only a duplicated tab takes the first one's session along.
- **Which products a customer looked at.** The catalog is public, so those requests carry no token.
- **The end of every session.** Somebody who closes the tab has not signed out, so the story just stops.
- **Every error.** The store reports what failed on our side: an answer with an Error ID, or a page that could not be drawn. Without a network, the report cannot get out either.
- **Signing out right after a laptop wakes up.** The token has run out by then, and the store does not get a new one for somebody who is leaving.

### What it means for privacy

The log has the customer's random ID, and a trace has their session. The app never writes their email address or IP address to either. The browser's own words for a page that failed are in it too, so keep customers' data out of error messages. Only somebody who can open Cognito can tell whose it is. The log is deleted after 14 days and a trace after 30, and the store's [own page about data](https://d38yluonbynlm6.cloudfront.net/privacy) says all of this.

## How a request gets to X-Ray

A log says what happened. A trace says how long each part took, and what was waiting for what. This is the first order in a new copy of the app, measured on a developer's machine:

| Starts at | Takes | What | Why |
| --- | --- | --- | --- |
| 0 ms | 160 ms | `PUT /api/v1/orders/{id:guid}` | The whole request |
| 69 ms | 2.5 ms | `SELECT … FROM catalog."Products" … ` | Locks the products. A second buyer waits here |
| 106 ms | 2.7 ms | `UPDATE catalog."Products" SET "StockQuantity" = @p0 …` | Takes the stock |
| 120 ms | 0.3 ms | `SELECT … FROM orders."Orders" …` | Is this a repeat of an earlier order? |
| 138 ms | 0.3 ms | `SELECT … sum(o0."Quantity") …` | Does the customer have too many already? |
| 154 ms | 1.0 ms | `INSERT INTO orders."Orders" …` | Saves the order |

The queries take 7 of the 160 milliseconds. The rest is .NET compiling this code for the first time: the next order took 14 in all. No log line says that.

A trace is made of **spans**. Each one is a piece of work with a start, an end and a parent. ASP.NET Core and the database driver already create them, so there is no measuring code in the features. What is left is to collect the spans and get them to AWS:

```mermaid
sequenceDiagram
    participant gateway as API Gateway
    participant lambda as Lambda
    participant app as API function
    participant collector as Lambda's collector
    participant xray as X-Ray

    gateway->>lambda: The request
    lambda->>lambda: Trace this one? The first each second, and 5% of the others
    lambda->>app: The request, with the ID of the trace
    app->>app: Continue that trace
    app->>collector: Each query, when it is done (UDP, same machine)
    app->>collector: The whole request, with its Error ID and session
    app->>lambda: The answer
    lambda->>gateway: The answer
    collector->>xray: Everything, in the background
```

**1. Lambda starts the trace.** Terraform switches that on. API Gateway's HTTP APIs cannot do it, so a trace begins one step later than the request:

```hcl
tracing_config {
  mode = var.tracing ? "Active" : "PassThrough"
}
```

**2. The app continues it.** Lambda gives the trace's ID in AWS's own format, and .NET reads the standard one. Without this translation, the app would not know that Lambda is tracing the request, and would add nothing:

```csharp
// From "Root=1-5759e988-bd862e3fe1be46a994272793;Parent=53995c3f42cd8ad8;Sampled=1"
// to   "00-5759e988bd862e3fe1be46a994272793-53995c3f42cd8ad8-01"
features.Headers.TraceParent = ToTraceParent(lambdaTrace);
```

**3. OpenTelemetry collects the spans.** It is the open standard for this. AWS stopped developing its own X-Ray library in favor of it, and only the last line below is about AWS:

```csharp
services.AddOpenTelemetry().WithTracing(tracing => tracing
    .SetResourceBuilder(resource)
    .SetSampler(new ParentBasedSampler(new AlwaysOffSampler()))
    .AddAspNetCoreInstrumentation(…)
    .AddSource("Npgsql", "System.Net.Http")
    .AddProcessor(new SimpleActivityExportProcessor(
        new XrayUdpExporter(resource.Build(), configuration["AWS_XRAY_DAEMON_ADDRESS"]))));
```

- **The sampler** follows Lambda's decision, and starts no trace of its own. Otherwise each time the app asks Lambda for its next request would become a trace, and AWS charges for every one.
- **The processor** sends each span when it ends. The usual one waits and sends many together, but Lambda freezes the app after the answer, and the waiting spans would be late or lost.
- **The exporter** sends to a small collector that Lambda runs next to the app. The customer hardly waits for that, and there is no extra process to deploy.

**4. Each trace gets the IDs from the log**, so an Error ID or a session finds it:

```csharp
request.SetTag("request_id", context.TraceIdentifier);
request.SetTag("session_id", CustomerSession.FindId(context));
request.SetTag("aws.xray.annotations", SearchTerms);
```

An exception goes along as well. OpenTelemetry has an option for that, but it misses the ones that our handler has already answered, so the app adds them itself. `StoreException` is what the two kinds of refusal have in common, and a refusal is no failure:

```csharp
if (context.Features.Get<IExceptionHandlerFeature>() is { Error: not StoreException and var error }) request.AddException(error);
```

**5. The function is allowed to send it.** That takes two permissions, in the function's own policy and in the boundary above it. They can add traces, and not read any:

```json
{
  "Sid": "SendTraces",
  "Effect": "Allow",
  "Action": ["xray:PutTelemetryRecords", "xray:PutTraceSegments"],
  "Resource": "*"
}
```

### What is in a trace

The SQL of each query, but never its values: `SET "StockQuantity" = @p0`, and not how many. An exception from a bug or an outage is there with its stack trace, and so are the IDs of the request and the session. There is no email address, no IP address, and not which browser it was. X-Ray keeps a trace for 30 days.

### What it costs, and how to turn it off

AWS charges $5 for a million traces, after the first 100,000 in a month. Set `tracing_enabled` to `false` in `infra/app/variables.tf` and merge it. Lambda and the app then both stop, and the permission goes away. Everything else on this page works without it.

### A trap to know about

AWS's exporter calls a private method of an OpenTelemetry package. Version 1.18 changed that method. After that update, everything still builds and runs, but no trace arrives and no error is shown. So the version stays at 1.17, Dependabot is told to leave it there, and [a test](../tests/NextAurora.Tests/TracingTests.cs) takes the collector's place and fails if nothing arrives.

## Somebody hears about it

A log helps only when somebody reads it. API Gateway counts the 5xx answers by itself, also when the function crashed and logged nothing. One is enough for an email with a link to the dashboard:

```hcl
metric_name         = "5xx"
statistic           = "Sum"
threshold           = 1
comparison_operator = "GreaterThanOrEqualToThreshold"
```

A refused order is a 409, so it wakes nobody up. An error that only happened in a browser sends no email either. It is in that customer's session, for when they call.

## How it is tested

| Test | What it makes sure of |
| --- | --- |
| [TracingTests.cs](../tests/NextAurora.Tests/TracingTests.cs) | A traced request arrives at the collector with its IDs and its exception, and one that Lambda does not trace sends nothing |
| [LoggingTests.cs](../tests/NextAurora.Tests/LoggingTests.cs) | An exception is logged once, under the ID that the customer sees, and the answer gives nothing away |
| [OrderEndpointTests.cs](../tests/NextAurora.Tests/OrderEndpointTests.cs) | A refused order is a 409 with its reason and one ordinary log line, and no error |
| [ProductEndpointTests.cs](../tests/NextAurora.Tests/ProductEndpointTests.cs) | A product that does not exist is a 404, and no failure in X-Ray |
| [CustomerSessionTests.cs](../tests/NextAurora.Tests/CustomerSessionTests.cs) | An error belongs to the session it happened in. A visitor has none. A reload stays in the session. The browser cannot make up events, write into somebody else's session or fill the log |
| [CognitoCustomer.test.tsx](../storefront/src/customer/CognitoCustomer.test.tsx) | Signing in and out is reported once. A reload or a renewed token is not a new sign-in, and stays in the same session |
| [Ordering.test.tsx](../storefront/src/components/Ordering.test.tsx) | An error is reported once, and a failing report does not get in the customer's way |
