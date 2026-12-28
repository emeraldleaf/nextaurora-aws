# When something goes wrong

An email from the alarm says that something failed. This page gets you from that email to the line of code, without searching through logs.

## An alarm email arrived

1. Open the link to the dashboard in the email, and sign in to AWS. `terraform output dashboard_url` in `infra/app` prints it too. It shows the last eight hours. For an older email, choose a time around the alarm at the top right.
2. Look at **Latest errors**. Each row says which exception it was, for which address, and the ID of the request. A function that ran out of time leaves only `Lambda: timeout`, and [the second query](#requests-that-failed-without-an-exception) finds its request.
3. Copy the `requestId` and look up [everything about that request](#follow-one-request). The stack trace names the file and the line.

| Alarm | What it means | What to do |
| --- | --- | --- |
| `nextaurora-server-errors` | At least one request got a 5xx answer in the last five minutes | The steps above. If **Latest errors** is empty for the time of the alarm, no exception was logged. Look at **Copies at work, and requests turned away** next, and then at [the second query](#requests-that-failed-without-an-exception) |
| `nextaurora-database-storage` | The database has less than 2 GB of disk left, of 20 | Raise `allocated_storage` in `infra/app/modules/database`. The store stays open meanwhile, but the disk can never be made smaller again. Then find out what grew |

After a bad deployment, the quickest repair is a pull request that reverts it. The next deployment puts the old code back.

## Follow one request

API Gateway gives every request an ID, and everything uses that same one:

| Where | Name |
| --- | --- |
| The answer, also when it worked | The `apigw-requestid` header, in the browser's Network tab |
| The store, when something failed on our side | `Error ID`, under the message |
| The API's own error answer | `requestId` |
| API Gateway's log, `/aws/apigateway/nextaurora` | `requestId` |
| The app's log, `/aws/lambda/nextaurora-api` | `Scopes.0.RequestId`, on every line written during the request |

So a customer can send you the ID from their screen, and it leads to everything there is. In the CloudWatch console, open **Logs Insights**, choose both log groups, set the time, and run:

```
fields @timestamp, @log, status, latencyMs, LogLevel, Message, Exception
| filter requestId = "PUT-THE-ID-HERE" or Scopes.0.RequestId = "PUT-THE-ID-HERE"
| sort @timestamp
```

## See where the time went

While `tracing_enabled` is on, AWS X-Ray draws a request as a timeline: starting the function, our code, and every query. In the CloudWatch console, open **Traces** and search for one of these:

```
annotation[request_id] = "PUT-THE-ID-HERE"
annotation[session_id] = "PUT-THE-SESSION-HERE"
service("nextaurora-api") AND responsetime > 1
```

Lambda traces the first request of each second, and one in 20 of the others. So on a busy day a request may have no trace, but it always has its log lines. X-Ray keeps traces for 30 days. [How a request gets there](observability.md#how-a-request-gets-to-x-ray) shows the code.

## What is in the log

Each line is JSON, with a field of its own for every value, so a query can filter and count without reading text.

| Line | When |
| --- | --- |
| `Order placed: {OrderId} for {Total} {Currency}` | The order is saved |
| `Order repeated: {OrderId} was already placed, so nothing changed` | A second click, or a retry after a lost answer |
| `{Subject} refused: {Id} because: {Reason}`, such as `Order refused: …` | Sold out, over the limit, prices in two currencies, or an ID that was used before. A normal answer, so no alarm |
| `Order cancelled: {OrderId}` | The stock is back |
| `{Subject} not found: {Id}`, such as `Order not found: …` | Somebody asked for one that is not there, or not theirs. The caller got a 404, and there is no alarm |
| `{Method} {Path} failed`, with the exception and its stack trace | The caller got a 500, and the alarm goes off |
| `Customer signed in`, `… loaded the page again…`, `… signed out` | The store reports it, because it happens on Cognito's pages |
| `Customer saw an error: {Detail}` | An Error ID was on their screen, or a page could not be drawn |
| `{Method} {Path} answered {Status} in {ElapsedMs} ms` | A signed-in customer's request about their orders. Requests for products are public, so nobody knows who sent them |
| `A transient exception occurred during execution. The operation will be retried…` | The connection to the database broke, and the app tries again. The customer notices nothing |

Each of these lines that belongs to a signed-in customer also has their session: `Scopes.1.SessionId` and `Scopes.1.CustomerId`. The customer's ID is a random one, and their email address is only in Cognito. The log is kept for 14 days.

## A customer asks for help

Open **Customer sessions** on the dashboard. It shows what each customer went through, line by line: signing in, their orders, the errors they saw, signing out. To see one customer only, paste their ID or a session's ID into the box at the top. [How to find it](observability.md#find-a-customers-session) starts from an Error ID, an order or an email address.

The database is the record of orders, and the log is not. When the connection breaks right after an order is saved, the second try finds it there and logs `Order repeated`, without an `Order placed` before it. A cancellation then logs nothing.

SQL is not in it, because it was most of the log and answered few questions. On your own machine, the Debug Console [shows every query](debugging.md).

### Requests that failed without an exception

In the log group `/aws/apigateway/nextaurora`:

```
filter status >= 500
| display @timestamp, requestId, route, status, functionLatencyMs, error, functionError
| sort @timestamp desc
```

A `functionLatencyMs` near 10,000 means that the function ran out of time.

### Requests that were turned away

`functionError` then says `The Lambda function is being throttled`, and **Turned away** on the dashboard is above zero for that time. One copy of the function handles one request at a time, and this AWS project may run 10 copies. A new copy needs one to three seconds to start. So about 20 requests in the same second, after a quiet time, are enough: they need more copies than there may be. No code of ours runs for the rest, and they get a 503.

It passes by itself, and mostly nobody notices, because the store tries twice more. An order that is turned away all three times is not placed. The store says so, and trying again sends the same order ID, so nobody gets it twice. If it happens with real customers, ask AWS for a higher limit under **Service Quotas**, AWS Lambda, "Concurrent executions". It costs nothing. Then set `api_max_concurrency`, so that the copies do not use up the database's connections. [How much it can take](../README.md#how-much-it-can-take) has the numbers.

### All lines about one order

In the log group `/aws/lambda/nextaurora-api`:

```
filter Message like "PUT-THE-ORDER-ID-HERE" or Scopes.0.RequestPath like "PUT-THE-ORDER-ID-HERE"
| display @timestamp, Message, Exception, Scopes.0.RequestId
| sort @timestamp
```

## Where errors are handled

[How the store tells you what happened](observability.md) has the code for this.

There are few `try` and `catch` blocks in this code, and that is on purpose. Every exception that nobody caught ends in one place, [GlobalExceptionHandler.cs](../src/NextAurora.Api/GlobalExceptionHandler.cs). It decides what the caller gets, and logs it once. For a bug or an outage, the answer is a 500 with nothing but the request's ID, and that sets off the alarm. A `catch` that only logs and throws again would write the same error twice, and one that logs and carries on would hide it.

| What happens | Who deals with it |
| --- | --- |
| Something a customer can do, such as ordering what is sold out | The code throws an exception of its own, such as `OutOfStockException`. `GlobalExceptionHandler` answers with a 409 or a 404 and the reason, and logs one ordinary line |
| A request that makes no sense, such as an order for nothing | The route answers 400 with the reason, before the database is asked anything |
| Something the code can repair, such as a broken connection, or two requests with one new order ID | It is caught right there, and tried again or turned into a refusal |
| Anything else is a bug or an outage | `GlobalExceptionHandler`: an error in the log, 500, alarm |
| The function crashes or runs out of time, so that no code of ours can run | API Gateway counts the 5xx, so the alarm still goes off |

## Not here

| Not here | Why not | When |
| --- | --- | --- |
| An alarm for errors in the customer's browser | They are in the customer's session, but no email is sent | Before the first real customer |
| Serilog, or a paid logging service | .NET writes this log itself, and Lambda sends it to CloudWatch | When logs have to go somewhere else |
