# How the store tells you what happened

A customer calls: "I tried to order, and it did not work." This page shows how the code makes sure that you can find out what happened, and why it is built this way. For what to do when an alarm arrives, see [When something goes wrong](operations.md).

| Question | What answers it | Code |
| --- | --- | --- |
| What happened to this request? | [One ID](#one-id-for-each-request) on every log line, in the answer and on the customer's screen | [RequestId.cs](../src/NextAurora.Api/RequestId.cs) |
| What went wrong in the code? | [One place](#errors-are-caught-in-one-place) that logs every unexpected exception, once | [Program.cs](../src/NextAurora.Api/Program.cs) |
| What did this customer go through? | [Their session](#a-customers-session), from signing in to signing out | [CustomerSession.cs](../src/NextAurora.Api/CustomerSession.cs) |
| Does somebody have to look? | No. [An alarm](#somebody-hears-about-it) emails the owner | [alarm](../infra/app/modules/alarm/main.tf) |

```mermaid
flowchart LR
    browser([Browser]) -->|"requests, and what<br/>only the browser knows"| gateway[API Gateway]
    gateway -->|"the request's ID and<br/>the checked token"| api[API function]
    gateway -->|one line for each request| gatewayLog[(API Gateway's log)]
    gateway -->|counts the 5xx answers| alarm[Alarm]
    api -->|JSON lines on the console| appLog[(App's log)]
    appLog --> dashboard[Dashboard]
    gatewayLog -->|when no code ran| owner
    alarm -->|email with a link| owner([Owner])
    owner --> dashboard
```

## Every log line is JSON

A log message looks like text, but each value also becomes a field of its own. .NET writes the code for it when the app is built, so a misspelled field stops the build:

```csharp
[LoggerMessage(LogLevel.Information, "Order placed: {OrderId} for {Total} {Currency}")]
private partial void LogPlaced(Guid orderId, decimal total, string currency);
```

The app writes to the console, and Lambda sends that to CloudWatch. So there is no logging library, no network call, and nothing that can get lost when Lambda pauses the app. This is one from a test run, slightly shortened:

```json
{
  "LogLevel": "Information",
  "Category": "NextAurora.Orders.Features.PlaceOrderHandler",
  "Message": "Order placed: 971cf5f2-762b-4f5f-865f-dad04f59a6f6 for 398.00 USD",
  "State": { "OrderId": "971cf5f2-762b-4f5f-865f-dad04f59a6f6", "Total": "398.00", "Currency": "USD" },
  "Scopes": [
    { "RequestId": "JEgLqipKiYcEMLQ=", "RequestPath": "/api/v1/orders/971cf5f2-762b-4f5f-865f-dad04f59a6f6" },
    { "CustomerId": "3f2a91c0-0000-0000-0000-000000000001", "SessionId": "20261227T153012Z-3f2a91c0" }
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

## Errors are caught in one place

There are few `try` and `catch` blocks in this code, on purpose. What to do depends on what kind of problem it is.

**A customer asks for something that is not possible.** This is no exception. The handler returns the reason, and the customer reads it on the page:

```csharp
if (products is null)
{
    return new(null, "A product in this order is no longer available in that quantity.");
}
```

**The code can repair it.** Only then is there a `catch`, and it names the one error it knows how to deal with. Everything else passes by:

```csharp
catch (DbUpdateException e) when (e.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
{
    // Two orders with one ID at the same moment, for different products.
    return IdIsTaken;
}
```

A connection that breaks is also repaired. Entity Framework runs the whole transaction again, up to two more times.

**Anything else is a bug or an outage.** It falls through to the one handler, which is a few lines in `Program.cs`:

```csharp
builder.Services.AddProblemDetails(options => options.CustomizeProblemDetails = context =>
{
    context.ProblemDetails.Extensions.Remove("traceId");
    context.ProblemDetails.Extensions["requestId"] = context.HttpContext.TraceIdentifier;
});
// …
app.UseCustomerSession();
app.UseExceptionHandler();
```

It writes the exception to the log with its stack trace, and answers 500. The caller gets the request's ID and nothing about the cause, because an error message can give away how the app is built:

```json
{ "type": "https://tools.ietf.org/html/rfc9110#section-15.6.1", "title": "An error occurred while processing your request.", "status": 500, "requestId": "JEgLqipKiYcEMLQ=" }
```

The order of the last two lines matters. The session comes first, so the exception is logged as part of it.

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

From the token that API Gateway has already checked. It says who the customer is (`sub`) and when they signed in (`auth_time`). The ID is that time and the first eight characters of the customer's ID. Sorting by it puts the newest session on top:

```csharp
$"{DateTimeOffset.FromUnixTimeSeconds(seconds):yyyyMMdd'T'HHmmss'Z'}-{customerId.AsSpan(0, 8)}"
```

The usual way is a random ID that the browser keeps and sends along. The token is better here for two reasons. A browser can send any ID it likes, but it cannot change a token. And the browser has nothing extra to keep, so the store still needs no cookie banner.

A few lines around every request put it on everything that is logged inside, also in the modules, which know nothing about sessions:

```csharp
using (BeginSession(logger, context.User.FindFirstValue("sub")!, sessionId))
{
    var started = Stopwatch.GetTimestamp();
    await next(context);
    // … and, unless it was one of the events below:
    LogRequest(logger, context.Request.Method, context.Request.Path, context.Response.StatusCode, …);
}
```

### What only the browser knows

Signing in and out happens on Cognito's pages, so the API never sees it. An error that the customer sees may never have reached the app either. So the store reports these:

```ts
await fetch('/api/v1/session-events', {
  method: 'POST',
  headers: { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/json' },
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
| `signedOut` | They clicked **Sign out** |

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
- **Which products a customer looked at.** The catalog is public, so those requests carry no token.
- **The end of every session.** Somebody who closes the tab has not signed out, so the story just stops.
- **Every error.** The store reports what failed on our side: an answer with an Error ID, or a page that could not be drawn. Without a network, the report cannot get out either.
- **Signing out right after a laptop wakes up.** The token has run out by then, and the page is gone before there is a new one.

### What it means for privacy

The log has the customer's random ID. The app never writes their email address or IP address to it. The browser's own words for a page that failed are in it too, so keep customers' data out of error messages. Only somebody who can open Cognito can tell whose it is. It is deleted after 14 days, and the store's [own page about data](https://d38yluonbynlm6.cloudfront.net/privacy) says all of this.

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
| [LoggingTests.cs](../tests/NextAurora.Tests/LoggingTests.cs) | An exception is logged once, under the ID that the customer sees, and the answer gives nothing away |
| [CustomerSessionTests.cs](../tests/NextAurora.Tests/CustomerSessionTests.cs) | An error belongs to the session it happened in. A visitor has none. The browser cannot make up events or fill the log |
| [CognitoCustomer.test.tsx](../storefront/src/customer/CognitoCustomer.test.tsx) | Signing in and out is reported once. A reload or a renewed token is not a new sign-in |
| [Ordering.test.tsx](../storefront/src/components/Ordering.test.tsx) | An error is reported once, and a failing report does not get in the customer's way |
