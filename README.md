<div align="center">

<a href="https://d38yluonbynlm6.cloudfront.net"><img src="docs/banner.jpg" alt="NextAurora on AWS. An online store as a modular monolith, in front of an aurora. The live store's product page is on the right."></a>

# NextAurora on AWS

**An online store in one .NET 10 app on AWS Lambda, with walls between its modules.**<br>
Customers sign in with an authenticator app, order, and change their minds.<br>
However many copies of the app run at once, the last item is sold once.

[![deploy](https://github.com/emeraldleaf/nextaurora-aws/actions/workflows/deploy.yml/badge.svg?branch=main)](https://github.com/emeraldleaf/nextaurora-aws/actions/workflows/deploy.yml)
[![Quality gate](https://sonarcloud.io/api/project_badges/measure?project=emeraldleaf_nextaurora-aws&metric=alert_status)](https://sonarcloud.io/dashboard?id=emeraldleaf_nextaurora-aws)
[![.NET 10](https://img.shields.io/badge/.NET-10-512BD4?logo=dotnet&logoColor=white)](src)
[![Terraform](https://img.shields.io/badge/Terraform-AWS-844FBA?logo=terraform&logoColor=white)](infra)
[![PostgreSQL 18](https://img.shields.io/badge/PostgreSQL-18-4169E1?logo=postgresql&logoColor=white)](infra/app/modules/database)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

**[Open the live store](https://d38yluonbynlm6.cloudfront.net)** · [Read the story](https://emeraldleaf.dev/projects/nextaurora-aws/) · [How it works](#how-it-works) · [Tests](#how-it-is-tested) · [Security](#security) · [Run it locally](#run-it-locally) · [Deploy your own](#first-deployment)

</div>

## What to look at

| Question | Answer | Where |
| --- | --- | --- |
| Can it oversell? | No. A test sends 32 orders at once to two copies of the app, for the last 12 items. It sells 12 and refuses 20 | [Signing in and ordering](#signing-in-and-ordering) |
| What if a click is sent twice? | It counts once. The tests send the same order 40 times at once to two copies of the app, and cancel one 40 times. The stock changes once each time | [The picture](docs/order-once.excalidraw.svg) |
| Who can deploy? | Only `main`, after its checks pass. No AWS keys are stored, and a pull request can only read AWS | [Security](#security) |
| How do you find out what broke? | An email arrives, and its link opens a page that names the exception. One ID follows a request through every log | [When something goes wrong](docs/operations.md) |
| What if a customer calls about a problem? | Their session is in the log as a story: signed in, ordered, saw an error, signed out. X-Ray shows their requests as timelines | [How it is built](docs/observability.md) |
| Is it one big ball of code? | No. Tests stop the build when a module reaches past another one's front door | [The code](#how-the-code-is-organized) |
| What went wrong on the way? | An 8-second first request, an API with too many rights, and more. Each with its fix, and how it was measured or tested | [What was found, and what changed](docs/what-changed.md), and [what that says](docs/how-problems-were-found.md) |
| What does it cost? | About $29 a month with the database on. One setting turns that off | [The database](#turn-the-database-on) |
| Why not microservices? | One team and one database do not need them. [NextAurora](https://github.com/emeraldleaf/NextAurora) runs the same store as five services, to compare | [The modules](docs/modular-monolith.excalidraw.svg) |

## Status

| Step | What it adds | State |
| --- | --- | --- |
| 1. Foundation | Function, API, logs, CI/CD, `GET /health` | [Live](https://lbcp9gcxo5.execute-api.us-east-2.amazonaws.com/health) |
| 2. Catalog | List, view, and search products from RDS | Switched on by `database_enabled`. It costs about $29 a month while it is on |
| 3. Store | Web pages to browse and search the products | [Live](https://d38yluonbynlm6.cloudfront.net) |
| 4. Orders | Customers sign in with MFA and place an order, which reserves stock in one transaction. Cancelling it returns the stock | In the store, while the database is on |
| 5. Images | Product images on S3 | Planned |
| 6. Background work | Payment, shipping, and notification from an SQS queue | Planned |

### First deployment, December 26, 2026

| Measured | Result |
| --- | --- |
| First request, while AWS starts the function | About 1 second, from a single cold start |
| Later requests, time spent in AWS | 2 to 30 milliseconds |
| Memory used | 104 of 512 MB |
| Plan after the deployment, for what already existed | No changes |
| Alarm after a real failure | The API was blocked on purpose. The alarm went off 56 seconds later, and the email arrived |

The first run stopped on a missing permission, `apigateway:TagResource`, which AWS's own policy checker says does not exist. The [IAM policies](#iam-policies) section has the details.

### The first request after a quiet period

AWS starts a new copy of the function when none is running, and its first product request has the most to set up. Measured on AWS with several new copies at once:

| Version | Middle value | Range | New copies |
| --- | --- | --- | --- |
| At first, with 512 MB | 8.1 seconds | 8.0 to 8.3 | 5 |
| Compiled before deploying | 4.8 seconds | 2.8 to 4.9 | 5 |
| And with 1024 MB, which also doubles the processor share | 2.3 seconds | 2.3 to 2.4 | 4 |

Starting the copy adds about 0.4 seconds. The database query took at most 0.26 seconds of the first version's 8. In a copy of the app on a Mac, three quarters of the request was compiling code, which is why compiling early came first. [Issue #5](https://github.com/emeraldleaf/nextaurora-aws/issues/5) has every measurement.

That leaves 2.3 seconds for the first visitor after a quiet period, who sees "Loading products…" meanwhile. For a demo, that is acceptable. These are the usual ways to go further, at the prices of December 2026:

| Not here | What it does | Why not |
| --- | --- | --- |
| Provisioned concurrency | Keeps one copy ready all the time | About $9 a month. AWS also refuses it for a project that may run 100 copies or fewer at once, and this one may run 10 |
| SnapStart | Starts a copy from a snapshot of one that has already started | By itself, it can only save the 0.4 seconds of starting. To save more, the app would have to answer a product request before AWS takes the snapshot. Every deployment would also have to publish a version, at about $4 a month for each one that is kept. It is the first thing to try when real customers wait |
| RDS Proxy | Shares a few database connections among many copies | It does not help a first request. It protects a database from too many connections, for about $22 a month, and [ten copies cannot open too many](#how-much-it-can-take) |

## How it works

![Overview. A browser calls CloudFront, which gets the pages from an S3 bucket and sends /api requests to API Gateway. The browser also opens Cognito to sign in with MFA. API Gateway checks the token and calls a Lambda function in a private network. The function uses PostgreSQL and reads its password from Secrets Manager. GitHub Actions deploys everything with Terraform. A CloudWatch alarm emails the owner about failures.](docs/overview.excalidraw.svg)

To change one of the hand-drawn pictures, open its file from `docs` at [excalidraw.com](https://excalidraw.com) and export it as an SVG again, with **Embed scene** on. The other diagrams are text in this file.

### A request

```mermaid
flowchart LR
    browser([Browser]) -->|HTTPS| cdn[CloudFront]
    browser -->|sign in| cognito[Cognito]
    cdn -->|pages| bucket[(S3 bucket)]
    cdn -->|/api| gateway[API Gateway]
    gateway -->|listed routes only,<br/>orders only with a token| api

    subgraph network [Private network, no internet access]
        api[API function<br/>.NET 10 on Lambda]
        database[(PostgreSQL<br/>on RDS)]
        endpoint[Secrets Manager<br/>endpoint]
        api -->|port 5432| database
        api -->|port 443| endpoint
    end

    endpoint --> secret[Secrets Manager<br/>database password]
    api -.->|timelines, while<br/>tracing_enabled is on| xray[X-Ray]
```

The pages and the API share one address, so the browser sees a single site and the API needs no CORS settings. CloudFront keeps copies of the pages, but never of an API answer. It sends an address without a file ending, such as `/orders`, to the store's one page, which says so when there is nothing to show.

API Gateway answers a request for any other route with a 404, and the function never starts. The function asks for the password only when it opens a new database connection. While the database is off, there is no private network, and the product and order routes do not exist. The store still opens then, and says that it could not load the products. Customers can sign in, but not order.

### Signing in and ordering

```mermaid
sequenceDiagram
    actor customer as Customer
    participant store as Store (browser)
    participant cognito as Cognito
    participant gateway as API Gateway
    participant api as API function
    participant db as PostgreSQL

    customer->>store: Sign in
    store->>cognito: Open the sign-in page
    customer->>cognito: Email, password, code from the app
    cognito->>store: One-time code
    store->>cognito: One-time code and proof (PKCE)
    cognito->>store: Token for 15 minutes, and a way to renew it
    loop Every 14 minutes, for up to 8 hours
        store->>cognito: Renew the token
        cognito->>store: New token
    end
    customer->>store: Order one
    store->>gateway: PUT /api/v1/orders/{id} with the token
    gateway->>gateway: Check signature, app, expiry and scope
    gateway->>api: The order and the customer's ID
    rect rgba(127, 127, 127, 0.15)
        note over api,db: One transaction
        api->>db: Lock the products, take the stock
        api->>db: Is there an order with this ID already?
        alt No, it is new
            api->>db: Save the order and commit
        else Yes, this is a repeat
            api->>db: Undo, so the stock stays as it was
        end
    end
    api->>store: The order, new or found
```

- **The function never checks a token itself.** API Gateway does that first, with Cognito's public keys, so a bad request costs almost nothing. The function could not fetch those keys itself: while the database is on, it has no internet access. Only API Gateway may call it, and it answers 401 when there is no customer.
- **A token lasts 15 minutes, but the customer stays signed in.** API Gateway cannot cancel a token, so a short life limits what a stolen one can do. The page renews it a minute before it runs out, for up to 8 hours. Loading the page again within an hour of signing in starts those 8 hours again. Signing out asks Cognito to cancel the token that gets the new ones, in every open tab. If renewing fails, as on a laptop that has just woken up without a network, the next request renews it first.
- **Tokens stay in the page's memory**, not in browser storage, where any script that gets into the page could read them. A reload loses them. Cognito remembers the customer for an hour after they signed in, so the page then asks it for new ones, and nobody has to click. After that hour, a reload means signing in again. A server that holds the tokens and gives the browser a cookie would do without this trip to Cognito. That is the better choice for a real shop, and one more thing to run.
- **The browser makes up the order's ID.** A retry sends the same ID, and gets the first order back. A double click counts as one click, also when the answer comes between the two. The browser keeps the ID until there is an answer, so this also holds after a reload.
- **The function looks for an earlier copy only after it has the lock.** If two copies arrive together and both look first, both find nothing. Behind the lock, the second one waits and then finds the first one's order.
- **Orders and stock change together.** Orders asks Catalog to reserve or return stock through one public interface, `ICatalogStock`, inside its own database transaction. Catalog locks the product rows, so two customers cannot both get the last item. Prices and names come from the database, never from the request.
- **Cancelling is safe to repeat too.** `POST /api/v1/orders/{id}/cancel` locks the order, marks it as cancelled and returns the stock, in one transaction. A second request waits for that lock, sees that the order is cancelled, and changes nothing. The order stays in the customer's list, marked as cancelled. The list holds 50, and leaves out the oldest cancelled ones first. If a late copy of the first request arrives after that, it gets a 409 and does not bring the order back.
- **A frozen function cannot keep a product locked.** The locks are in PostgreSQL, so they work across every copy of the function. If a copy stops halfway through an order, PostgreSQL ends its transaction after five seconds and frees the locks. Without that limit, RDS would wait 24 hours.
- **There is no message queue and no outbox,** because an order sends no messages: everything it changes is in one database. The first email or payment would be the reason to add an outbox.

![How the same order is placed only once. The browser reuses the order's ID until it gets an answer. When two copies of an order for the last lamp arrive together, the first locks the lamp's row, takes it, saves the order and commits. The second waits for the lock, finds the order's ID already saved, changes nothing and returns the first order.](docs/order-once.excalidraw.svg)

### A deployment

```mermaid
flowchart TB
    subgraph pr [Pull request: can only read AWS]
        direction LR
        check1[Run the tests<br/>and checks] --> plan[terraform plan<br/>as ci-plan]
    end

    subgraph main [Push to main: can change AWS]
        direction LR
        check2[Run the tests<br/>and checks] --> apply[terraform plan<br/>and apply<br/>as ci-apply] --> migrate[Invoke the<br/>migrate function] --> call[Call the API] --> upload[Upload and open<br/>the store and the<br/>sign-in page]
    end

    pr -->|review and merge| main
```

GitHub gets temporary credentials for `ci-plan` or `ci-apply` by showing AWS a signed token that names the repository, and either the branch or that it is a pull request. AWS accepts `ci-apply` only for a run on `main`, and the workflow uses it only after a push. If a step fails, the ones after it do not run, and nothing is rolled back. While the database is off, there is no migrate function, so that step does nothing.

The new code starts a few seconds before the migrate function changes the tables. If the code needs a new column, requests that use it fail during those seconds, and the alarm may send an email. That is acceptable for a demo. With real customers, a first deployment would add the column, and a second one the code that uses it.

### An alarm

```mermaid
flowchart LR
    error[A request gets<br/>a 5xx error] --> count[API Gateway<br/>counts it]
    count --> alarm[CloudWatch alarm<br/>1 or more in 5 minutes]
    alarm --> topic[SNS topic] --> email([Email])
```

API Gateway does the counting, so the alarm also covers failures the code never sees, such as a function that crashes or runs out of time. A second alarm watches the database's disk.

The email links to a dashboard with requests, errors, speed, cold starts, customer sessions, orders and the database on one page. Its **Latest errors** names the exception and the request's ID, which is the same in every log and next to the error on the customer's screen. [When something goes wrong](docs/operations.md) goes from the email to the line of code, and explains why there are so few `try` and `catch` blocks.

### The Terraform

![The Terraform. The bootstrap folder, applied by hand, holds the state bucket, GitHub sign-in, two CI roles and the permissions boundary. The app folder, applied by GitHub Actions, connects eight modules: storefront, sign_in, http_api, lambda_function, database, network, dashboard and alarm. The database and network exist only with database_enabled, and the alarm only with alarm_email.](docs/terraform.excalidraw.svg)

There are two folders because a deployment must not be able to change its own permissions. `infra/bootstrap` decides what GitHub Actions may do, so only a person applies it. [IAM policies](#iam-policies) has the details.

## How the code is organized

| Path | What it holds |
| --- | --- |
| `src/NextAurora.Api` | The web host. Adds each module, connects to the database, and starts the app, on Lambda or on your machine. Also holds the migrate function |
| `src/NextAurora.Catalog` | The Catalog module: products, search and stock, in its own database schema |
| `src/NextAurora.Orders` | The Orders module: placing, cancelling and listing orders, in its own database schema |
| `src/NextAurora.Shared` | The two kinds of exception that every module can throw: "conflict" and "not found". Nothing else is shared |
| `tests/NextAurora.Tests` | The .NET tests. More than half of them run on a real PostgreSQL |
| `storefront` | The store's pages: React and TypeScript, with their own tests. [Its README](storefront/README.md) explains how a click becomes an order, and why the code is the way it is |
| `infra/bootstrap` | State bucket, GitHub OIDC provider, the two CI roles, and the permissions boundary for functions. Applied from a laptop |
| `infra/app` | The API's function, role, and logs, API Gateway, the store's bucket and CloudFront, customer accounts in Cognito, a dashboard, and optional alarms. When switched on, also the network, the database, and the migrate function. Applied by CI |
| `okl` | Lessons and decisions for coding agents, loaded into [okl](https://github.com/emeraldleaf/okl) |

### Vertical slices

The code is grouped by what the store does, not by kind of class. Inside a module, one file holds one use case, so "place an order" is read from top to bottom in one place:

```text
src/NextAurora.Orders
├── OrdersModule.cs      The front door: registers the handlers and maps the routes to them
├── Features             One file for each thing a customer can do
│   ├── PlaceOrder.cs    The request, its checks, and the handler with its transaction
│   ├── CancelOrder.cs
│   ├── GetOrders.cs     A short query, straight to what the page needs
│   └── OrderDto.cs      What the API answers with, shared by the three above
├── Domain
│   ├── Order.cs         The rules of an order. Knows no database, no web and no other module
│   └── OrderExceptions.cs   Why the store can refuse an order, with the text the customer reads
└── Data                 The tables: the DbContext and its migrations
```

`NextAurora.Catalog` has the same shape, plus `ICatalogStock.cs`, the only thing Orders may use from it.

The rule is to pick the lightest thing that holds:

| Instead of | Here | What makes it hold |
| --- | --- | --- |
| A project for each layer | Folders, and one project for each module | [Architecture tests](tests/NextAurora.Tests/ModuleBoundaryTests.cs) keep the domain clean, and the compiler keeps modules apart |
| Repositories around the database | Handlers use the `DbContext` directly | Tests run on a real PostgreSQL, so there is nothing to fake |
| The same structure for every feature | Listing products is one query. Placing an order has locks, a transaction and an `Order` class | Each one is as complex as its job |
| A pipeline for checks and transactions | Written out in the two slices that need each | A third or fourth copy would be the reason to share it |

A request that cannot be done, such as an order for something sold out, throws an exception of its own, such as `OutOfStockException`. [One handler](src/NextAurora.Api/GlobalExceptionHandler.cs) turns every exception into an answer and logs it once. A refusal is a 409 or a 404 and an ordinary log line. Anything unexpected is a 500, an error in the log and an email. [How the store tells you what happened](docs/observability.md#errors-are-handled-in-one-place) shows the code.

### The modules

![NextAurora is a modular monolith. One application, deployed as one package, holds the Orders and Catalog modules. Orders reaches Catalog only through ICatalogStock, with a method call. Both use one PostgreSQL database, each with its own schema, and one transaction covers both. Numbered steps follow an order from sign-in to commit.](docs/modular-monolith.excalidraw.svg)

Each module is its own project with one public class, such as `CatalogModule`, and at most a small contract for the others, such as `ICatalogStock` and what it returns. Apart from the generated migrations, everything else in it is internal, so the compiler stops one module from reaching into another's tables.

## How a change is made

```mermaid
flowchart TB
    subgraph laptop [On a laptop]
        direction LR
        plan[Plan<br/>pick the lessons<br/>it could break] --> write[Write the code<br/>and its tests] --> review[Review the change<br/>against the lessons] --> push[git push<br/>stops if a lesson's<br/>files changed]
    end

    subgraph pr [Pull request]
        direction LR
        tests[Tests on a real<br/>PostgreSQL, module<br/>and store tests] --> tfplan[terraform plan<br/>on the live project]
        scans[Lint, security scan,<br/>Terraform tests] --> tfplan
        bots[Reviews by CodeRabbit<br/>and SonarCloud]
    end

    subgraph live [main]
        direction LR
        deploy[Deploy and<br/>migrate] --> smoke[Call the live API,<br/>open the store] --> learn[A surprise becomes<br/>a lesson for the<br/>next plan]
    end

    laptop --> pr -->|the owner says yes| live
```

The lessons are in [okl](https://github.com/emeraldleaf/okl). A coding agent gets the ones that fit each task and each file it opens, so a mistake made once is less likely to come back. A lesson can have a check that proves it. When the files it is about change, `git push` stops until that check has passed again. See [Lessons for coding agents](#lessons-for-coding-agents).

GitHub accepts a commit on `main` only when the tests, the scans and the plan have passed for it. [main-ruleset.json](.github/main-ruleset.json) is a copy of that rule. GitHub does not read the file, so a change to the rule has to be made in both places.

Pull requests from a fork or from Dependabot get no plan, because GitHub gives them no way into AWS, and it counts a skipped check as passed. So before merging one, the owner reads the change and then makes the plan: by merging `main` into Dependabot's branch (or pushing an empty commit to it, if it is up to date), or by pushing the fork's commits to a branch of this repository and opening a pull request from there.

| Environment | What it is | Changed by |
| --- | --- | --- |
| Your machine | The app, the store and PostgreSQL, with one made-up customer | You |
| Pull request | A PostgreSQL that lives for one test run, and a plan that only reads AWS | Every push |
| Live | The one project on AWS | `main` |

There is no separate environment for acceptance tests (UAT). It would double the $29 a month for a store without real customers. Before the first one, this is the plan:

- **Code moves up.** UAT is a second AWS project with its own state and its own CI roles, made from the same `infra/app`. `main` deploys there first. A person tries it and approves, and then the same package goes to the live project, not a new build.
- **Data does not move down.** Every new database starts with the sample products, so an environment is refreshed by making it again. Customers' orders and accounts stay in the live project. If a problem can only be found with real data, a copy is restored inside the live project, names and customer IDs are replaced there, and only that result leaves it.
- **Going back** means a pull request that undoes the change. A deployment stops when its commit is no longer the newest on `main`, so an old one cannot put old code back by accident. Going back works only when the new tables still suit the old code, so a column is added in one release and an old one removed in a later one.

## How it is tested

More than half of the .NET tests run on a real PostgreSQL 18, which [Testcontainers](https://testcontainers.com) starts in Docker. A fake database could not run the tests that matter most here, because it has no row locks.

| Kind | What it proves | Tests |
| --- | --- | --- |
| Integration, on a real PostgreSQL | Customers racing for the last item, repeated and cancelled orders, a connection that dies or goes silent halfway, an order that freezes while it holds a lock, one customer asking for another's order, one customer trying to take everything, a refusal that must not look like a failure, a database user who can do nothing but what the API needs | 63 |
| Unit | The product's own rules, and how much one page may hold, with no database | 11 |
| Architecture | Modules stay behind their front doors, and domain code knows nothing about the database or the web, and only the exceptions are shared | 6 |
| Health | The API starts and answers without a database | 1 |
| Logging | An exception is logged once, with its file and line, under the ID the customer sees, and the customer learns nothing else. The migrate function logs its migrations, and not every query | 4 |
| Sessions | An error is in the session it happened in, a visitor has no session, a reload stays in it, and nobody can write into somebody else's | 21 |
| Tracing | A traced request arrives at the collector, with its IDs and its exception, others send nothing, and nobody can choose the trace | 11 |
| Store | What a customer sees and clicks, including a retry after no answer, a token that ran out, a reload, the start of the page, a page that cannot be drawn, the ID of a failed request, and what it reports to the session | 82 |
| Terraform, with made-up providers | The switches, what each module promises, and who may do what in AWS | 21 |

Every pull request runs all of them, plus a security scan and, except for those from Dependabot or a fork, a real `terraform plan`. After each deployment, the workflow calls the live API and opens the live store. No test signs in with a real Cognito account. That has to be checked by hand.

Measured on December 28, 2026, without the generated migrations, the tests run 94% of the app's lines and 99% of the store's. Every line of the handlers that place, cancel and list orders is covered. What is left is mostly code that needs AWS itself, such as the migrate function and the connection to RDS, and the start of the app. Each deployment runs that part for real. For the store, `npm test` fails below 95%, and counts files that have no test at all.

### How much it can take

| Limit | Value | What happens above it |
| --- | --- | --- |
| Requests to the API, for all customers together | 5 a second, after a burst of up to 10 | API Gateway may answer 429, and those requests never reach the app. AWS does not promise an exact cut-off. The store tries an order again with the same ID |
| Copies of the function | 10 today, which is this AWS project's quota and not a limit of ours. A copy handles one request at a time | AWS turns the request away, and the caller gets a 503. [What that looks like](docs/operations.md#requests-that-were-turned-away) |
| Database connections | 2 for each copy, so 20 with today's quota | With today's quota, there are never more copies than the database can serve. Once AWS raises it to 120 or more, set `api_max_concurrency` to 20. AWS refuses that any earlier |

The first limit is low on purpose, to keep a flood of requests from costing money. It is a setting. At 30 milliseconds a request, ten copies could answer about 300 a second, but that is arithmetic: nobody has put a load on the live store to find out. What the tests do prove is that a crowd cannot make it wrong. Customers racing for the last item, repeated clicks and dead connections never sell an item twice.

## Run it locally

You need the .NET 10 SDK, Docker, and Node.js: 22.13 or later in the 22 series, or 24 or later. You do not need an AWS account.

**In VS Code**, install the C# extension it recommends, press F5 and choose **Store and API**. That starts the database, the API and the store, and opens the store in Chrome. Breakpoints work in the C# and in the TypeScript. [Debug the store](docs/debugging.md) shows how to place one and follow an order through the code.

**In a terminal**, start the database and the API:

```bash
docker compose up -d --wait
dotnet run --project src/NextAurora.Api
```

Then the store, in a second one:

```bash
cd storefront
npm ci
npm run dev
```

The store is at `http://localhost:5173`, and the API at `http://localhost:5080`. The app creates its tables and sample products on startup, in Development only. `docker compose down` stops the database and keeps your data. Add `--volumes` to start over with the sample products.

The store passes `/api` on to the API, as CloudFront does on AWS. There is no Cognito or API Gateway on your machine, so both sides treat you as one made-up customer who is always signed in. The API does that in Development only, and a build of the store leaves it out.

There is no .NET Aspire here. It pays off when many services have to start together and find each other. This is one app and one database, and a short `compose.yaml` covers that.

### Run the tests

```bash
dotnet test
cd storefront && npm ci && npm test && npm run lint
```

The .NET tests start their own PostgreSQL container and remove it afterwards, here and in CI, so they never touch your local data. To use a server you already have, set `NEXTAURORA_TEST_SERVER`, for example `Host=localhost;Username=postgres;Password=postgres`. It has to check passwords, which the local one above does not, because one test changes a password while the app is running. The tests create a separate database there and drop it afterwards. The user `nextaurora_api` stays, without a password. The store's tests need neither the API nor Docker.

## Check the infrastructure

None of this needs an AWS account, and CI runs the same checks on every pull request. You need Terraform, [TFLint](https://github.com/terraform-linters/tflint), and [Checkov](https://www.checkov.io).

```bash
cd infra
tflint --init && tflint --recursive --config="$PWD/.tflint.hcl"
checkov --directory . --framework terraform --compact --quiet
terraform -chdir=bootstrap init -backend=false
terraform -chdir=bootstrap test
terraform -chdir=app init -backend=false
terraform -chdir=app test
```

The tests in `infra/app/tests` use made-up providers, so they create nothing and cost nothing. They turn the database and the alarm on and off, and check what each module promises. They cannot show that AWS accepts the settings or that the IAM policies allow enough. Only a real deployment does, so each one ends by calling the API.

The tests in `infra/bootstrap/tests` hold three rules that no linter knows: pull requests can only read AWS, a deployment cannot widen its own access, and only `main` can sign in as `ci-apply`.

A Checkov finding this project accepts has a `checkov:skip` comment with the reason, next to the resource.

## Security

| Risk | What limits it |
| --- | --- |
| Someone steals an AWS key | There is none to steal. GitHub Actions signs in with a token that lasts an hour at most, and functions get short-lived credentials from AWS |
| Bad code reaches AWS | A GitHub rule lets `main` accept only commits that passed the tests, the security scan and `terraform plan`. A pull request can only read AWS. One from a fork or from Dependabot gets no plan, and [needs one before it is merged](#how-a-change-is-made) |
| A deployment gives itself more access | It cannot change its own roles, and every function role must carry a [permissions boundary](#iam-policies) |
| Someone reaches the database | It has no public address, and its firewall only lets the functions in. Storage and connections are encrypted |
| A bug in the API lets somebody at the database | The API signs in as a user who can read the store, place orders and change four columns. It cannot delete an order, change a price or touch a table, and it cannot read the password of the user who can. The migrations use that one, in a function that nobody can call from outside |
| A database password leaks | AWS makes up both, and neither is in the code, the settings or Terraform's state. The one that owns the tables changes every seven days. The API's own changes when somebody raises its version in `infra/app/modules/database` |
| Someone changes the store's pages | Only `ci-apply` and the owner can write to their bucket, and only CloudFront can read it |
| A script that does not belong runs in a page | The browser is told to run scripts from this site only, and never to show the store inside another one |
| Requests that should not exist | API Gateway accepts HTTPS only, and only the listed routes. The app limits search length and page size |
| Someone guesses or steals a password | Everyone needs a second step from an authenticator app. New customers set it up right after they confirm their email address, and cannot get in before they do. Cognito makes each wrong guess wait longer, up to about 15 minutes, and a failed sign-in does not say whether the address has an account. Signing up does. Our code never sees a password |
| Someone uses a customer's token | Both kinds stay in the page's memory. The one for the API works for 15 minutes at most. It can call this API and read the customer's own email address, but cannot change the account. The one that gets new tokens works for up to 8 hours. Signing out asks Cognito to cancel the one that the page has |
| A customer reaches someone else's orders | The customer's ID comes from the checked token and is part of the query. Tests with two customers show that neither can see or cancel the other's orders. They name the customer without a token, because checking it is API Gateway's part |
| Someone orders at a made-up price | The request holds only product IDs and quantities. The rest comes from the database |
| One customer takes all the stock | A customer can have 5 of each product at most, counting all orders they have not cancelled. The count happens while the product is locked, so many orders at once do not get around it. Somebody with several accounts still can, until there are payments |
| Customers do not know what is kept about them | The [Your data](https://d38yluonbynlm6.cloudfront.net/privacy) page says what, why and for how long. There is no cookie banner, because the browser keeps nothing that needs one. What signed-in customers do is logged under a random ID for 14 days, to help them when something goes wrong. Timelines of requests are kept for 30 |
| A package turns out to have a known weakness | The .NET build stops, and a check every Monday finds it when nobody is building. GitHub alerts the owner about the store's packages. Once a month, Dependabot opens pull requests with newer versions of the packages, the providers and the workflow actions |
| A flood of requests | AWS blocks common network attacks at no charge. CloudFront answers most requests for pages from its own copies. API Gateway allows about 5 requests a second, which limits the cost. All visitors share that limit, so a flood can still keep others out |
| Failures nobody notices | An alarm sends an email after any 5xx error, and before the database's disk is full |
| An error message gives away how the app works | It holds the request's ID and nothing else. The details are in the log, which knows the customer only by a random ID |

Left out on purpose, and when to add it:

| Not here | Why not yet | When |
| --- | --- | --- |
| A web application firewall (AWS WAF) | It costs about $7 a month or more, and there are no payments to protect. Cognito already slows down guessing. It cannot attach to this type of API, but it can attach to CloudFront and to Cognito | Before the first real customer. The API's own address must then refuse requests that skip CloudFront |
| Sending email through Amazon SES | Cognito's own sender is free but stops at 50 emails a day. Sign-up is open to all, so somebody could use those up, and new customers would then get no code | Before the first real customer |
| A sign-in that survives a reload for more than an hour | It needs a server that holds the tokens. See [Signing in and ordering](#signing-in-and-ordering) | When it bothers customers |
| A button to delete your own account | The owner does it when somebody asks. See [Delete a customer's account](#delete-a-customers-account) | Before the first real customer |
| Administrators | Nobody manages products in the store yet | With the first page for them |
| Deletion protection and longer backups | The products are a demo that a new database starts with again, the orders are for show, and the database has an off switch | Before the first real customer, for the accounts and the database |

## IAM policies

Each role gets only what it needs, and every policy is a file you can read:

- `ci-plan` can only read, and no passwords. It may ask AWS to make up a random one, because Terraform does that in every plan and then throws it away. It covers what `infra/app` contains today, with the database and the alarm on or off. It has `lambda:ListTags` because AWS leaves a function's tags out, without an error, when that is missing, and every plan would then show changes that are not real.
- `ci-apply` lists what a deployment changes. The role also gets the `ci-plan` policy, so the reads are written once. That one is attached as a policy of its own, `nextaurora-ci-reads`, because the two together are longer than the 10,240 characters AWS allows inside a role. AWS's policy checker says `apigateway:TagResource` does not exist, but creating the API's stage fails without it.
- CloudFront and Cognito give their settings random IDs, so both roles name them by type and not by name. Only the function that sorts out page addresses is named. That is acceptable while this project has only one store. Neither role can list, read or change a single customer, but `ci-apply` can delete all of them at once, by deleting the user pool.
- `fn-api` and `fn-migrate` are what each function may do. Sending traces to X-Ray is allowed on `*`, because AWS has no narrower choice. It can only add traces, and not read any.
- `fn-boundary` is a permissions boundary: the most any function may ever do, whatever its own policy says. `ci-apply` can only create or change a function role that carries it, and cannot edit or remove it. Without it, a deployment could write itself a role with full access and run code with it.

A new kind of resource needs its read permissions in `ci-plan` and its write permissions in `ci-apply`. If a function needs something new, `fn-boundary` has to allow it as well. Those three live in `infra/bootstrap`, which CI cannot change, so apply it from your own machine before merging.

| File | Template values available |
| --- | --- |
| `infra/bootstrap/policies/ci-plan.json.tftpl` | `account_id`, `region`, `state_bucket` (ARN), `state_key` |
| `infra/bootstrap/policies/ci-apply.json.tftpl` | Same as above, and `fn_boundary` (ARN) |
| `infra/bootstrap/policies/fn-boundary.json.tftpl` | `account_id`, `region` |
| `infra/app/policies/fn-api.json.tftpl` | `log_group_arn`, `api_secret_arn` (null while the database is off), `tracing` |
| `infra/app/policies/fn-migrate.json.tftpl` | `log_group_arn`, `db_secret_arn`, `api_secret_arn`. Not deployed until the database is on, but the tests read it |

Use them as `${state_bucket}` inside the JSON.

## First deployment

You also need Terraform 1.11 or later, the AWS CLI signed in to your account, and the GitHub CLI.

1. Create the GitHub repository, without pushing yet, then get its two IDs. The OIDC trust policies need them.

   ```bash
   gh repo create nextaurora-aws --public --source .
   gh api repos/{owner}/{repo} --jq '.owner.id, .id'
   ```

2. Copy `infra/bootstrap/terraform.tfvars.example` to `terraform.tfvars` in the same folder and fill it in.
3. [Check the infrastructure](#check-the-infrastructure).
4. Comment out the `backend "s3"` block in `infra/bootstrap/versions.tf`, because the bucket does not exist yet. Then apply bootstrap. CI cannot do this, because it creates the role CI signs in with.

   ```bash
   cd infra/bootstrap
   terraform init
   terraform apply
   ```

5. Move bootstrap's state into the new bucket. Save the bucket name first, because `terraform output` stops working once the backend changes.

   ```bash
   BUCKET=$(terraform output -raw state_bucket)
   ```

   Put the `backend "s3"` block back, then:

   ```bash
   terraform init -migrate-state \
     -backend-config="bucket=$BUCKET" \
     -backend-config="region=us-east-2"
   ```

6. Tell GitHub where to deploy, using the values from `terraform output`.

   ```bash
   gh variable set AWS_REGION --body us-east-2
   gh variable set TF_STATE_BUCKET --body <state_bucket>
   gh variable set AWS_PLAN_ROLE_ARN --body <ci_role_arns.plan>
   gh variable set AWS_APPLY_ROLE_ARN --body <ci_role_arns.apply>
   gh secret set AWS_ACCOUNT_ID
   ```

   The account ID is a secret so that the logs of a public repository hide it. Terraform stops if the credentials belong to any other account.

7. Decide whether you want the database now. It costs about $29 a month and is on by default. To keep it, do the two checks in [Turn the database on](#turn-the-database-on) first. To start without it, set the default of `database_enabled` to `false` in `infra/app/variables.tf`.
8. Commit and push to `main`. The workflow's `terraform apply` step prints `store_url`, the address to open, and `api_url`; `curl` that one with `/health` on the end. The first run takes a few minutes longer, because CloudFront sends its settings around the world.

9. When that run is green, protect `main`. Run this in the top folder of the repository. From then on, GitHub accepts only commits that passed the checks, and nobody can delete the branch or rewrite its history.

   ```bash
   gh api repos/{owner}/{repo}/rulesets --input .github/main-ruleset.json
   ```

After that, work in pull requests: opening one runs the tests and `terraform plan`, and merging it runs `terraform apply`.

## Get an email when the API fails

1. Store your address as a secret, not a variable, so the logs hide it. It is still readable in the Terraform state.

   ```bash
   gh secret set ALARM_EMAIL
   ```

2. After the next deployment, click the link in the email from AWS. No alarm reaches you until you do.

You then get an email when the API returns a 5xx error, at most one until a five-minute period passes without errors, and one when the database runs low on disk. [When something goes wrong](docs/operations.md) says what to do then. Without the secret there is no alarm.

## Help a customer who lost their phone

Without the authenticator app, nobody can sign in, and only you can reset it. First make sure that the person really owns the account, for example by answering from its email address. Then:

```bash
aws cognito-idp admin-delete-software-token --region us-east-2 \
  --user-pool-id <user_pool_id> --username <email>
```

The next sign-in asks for the password and then shows how to set up a new app. The pool's ID is the last part of `issuer` in the store's `/config.json`.

## Delete a customer's account

First make sure that the person really owns the account, or anyone could have a stranger's account deleted. A sender's address can be faked, so write to the account's own email address and wait for a yes. Then open the `nextaurora` user pool in the Cognito console, find the person under **Users**, disable them, and delete them.

That removes their email address, password and authenticator app. Their orders stay in the database under a random ID, as the store's page about data tells them.

## Turn the database on

The network, database, and Secrets Manager endpoint cost about $29 a month, so `database_enabled` can switch them off.

1. Leave the network interface permissions in `fn-api` in place when the database is off again: Lambda uses them to detach.
2. Check that your region offers the instance. An empty list means it does not.

   ```bash
   aws rds describe-orderable-db-instance-options --engine postgres \
     --db-instance-class db.t4g.micro --region us-east-2 \
     --query "OrderableDBInstanceOptions[?starts_with(EngineVersion, '18')].EngineVersion"
   ```

3. Check how many functions your account may run at once.

   ```bash
   aws lambda get-account-settings --region us-east-2 \
     --query AccountLimit.ConcurrentExecutions
   ```

   New accounts start low, often at 10, and that already keeps the API from using up the database's connections. Once the number is 120 or more, it no longer does: set the default of `api_max_concurrency` to 20 in `infra/app/variables.tf`. AWS refuses that setting any earlier, because it keeps 100 free for other functions.
4. Set the default of `database_enabled` to `true` in `infra/app/variables.tf` and merge it. The deployment creates the database, then invokes `nextaurora-migrate` to add the tables and sample products.

   If the API was already deployed, the first run fails. Either `terraform apply` stops with "Provider produced inconsistent final plan", or it succeeds and the last step, **Call the API**, gets a 500 error. Choose **Re-run failed jobs** in GitHub, and the second run finishes the work. Do it soon: by then the database exists and costs money, but the API is not connected to it. This is a known bug in Terraform's AWS provider ([#34913](https://github.com/hashicorp/terraform-provider-aws/issues/34913), [#38755](https://github.com/hashicorp/terraform-provider-aws/issues/38755)): it overlooks settings added to an existing function when their values are not known yet.

Setting it back to `false` deletes the database and its data, including all orders. Customer accounts stay. Allow 20 minutes or more, because AWS is slow to release a function's network interfaces.

## Lessons for coding agents

Each clone has its own lesson store, so run this once after cloning. It needs Terraform. It installs the hooks, loads the three lesson files and okl's own React lessons, and retires starter lessons about tools this repo does not use.

```bash
./okl/setup.sh
```

It also ties five lessons to the files they are about, each with a check that must pass. When one of those files changes, a push stops until you run `okl reverify --yes` and the checks pass again. CI runs the same checks for everyone.

Edit lessons in the files under `okl/` and run it again, rather than changing the store. Use only tags that okl knows, because it stops at the first other one. CI runs this script on a fresh clone too, so a lesson that does not load fails the build.

## Tear down

```bash
dotnet publish src/NextAurora.Api -c Release -o artifacts/api
cd infra/app
terraform init -backend-config="bucket=<state_bucket>" -backend-config="region=us-east-2"
terraform destroy
```

It asks for `account_id`. The store's bucket goes too, with its pages, and so do all customer accounts.

Bootstrap can stay; it costs next to nothing. Its bucket has `prevent_destroy` set, so removing it is a deliberate edit.
