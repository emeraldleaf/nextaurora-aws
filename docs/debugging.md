# Debug the store on your machine

One key starts the database, the API and the store with a debugger attached to both sides. You can stop a click in the browser's code, and then follow it through the C# to the database.

## Start

1. Start Docker Desktop. The database runs in it.
2. Open the repository's folder in VS Code, and install the C# extension it recommends.
3. Open **Run and Debug** (`⇧⌘D`, or `Ctrl+Shift+D`), choose **Store and API** in the list at the top, and press `F5`.

The first start takes longest, because it downloads the packages and the database. After that, Chrome opens the store at `http://localhost:5173`. Nobody has to sign in: on your machine, you are one made-up customer.

VS Code remembers your last choice in that list. If the store does not open, check that it still says **Store and API** and not **API**.

`⇧F5` stops everything except the database, which keeps your orders for next time.

## Place a breakpoint

A breakpoint stops the program just before a line runs. Click to the left of the line's number, and a red dot appears. Click it again to remove it. `F9` does the same for the line the cursor is on.

Try it:

1. Open [PlaceOrder.cs](../src/NextAurora.Orders/Features/PlaceOrder.cs) and place one in `HandleAsync`, on `var quantities = …`.
2. In the store, click **Order one**.
3. VS Code comes to the front with that line in yellow. The browser waits for its answer.

A gray, hollow dot means that this code is not loaded. In the C#, check that the API is running. In the store's code, load the page again once.

To stop only sometimes, right-click the dot and choose **Edit Breakpoint**. `request.Lines!.Count > 1` stops only for an order with several products. **Logpoint** in the same menu writes a line to the Debug Console and does not stop at all.

## Step through the code

| Key | What it does | Use it when |
| --- | --- | --- |
| `F5` | Continue to the next breakpoint | You have seen enough here |
| `F10` | Step over: run this line and stop at the next | The method on this line is not interesting |
| `F11` | Step into: go inside the method on this line | It is |
| `⇧F11` | Step out: finish this method and return to its caller | You went in too far |
| `⇧⌘F5` | Restart. On Windows and Linux, `Ctrl+Shift+F5` | You changed the C# |

On a Mac, hold `fn` as well if the keys change the brightness or the volume. macOS also uses `F11` to show the desktop. Turn that off in System Settings, under Keyboard Shortcuts, or use the buttons at the top of VS Code.

Changes to the store's code show up in the browser right away, without a restart.

While the program is stopped:

- Point at any variable to see its value. **Variables** on the left lists them all.
- **Watch** keeps an eye on an expression, such as `products?.Count`.
- **Call Stack** shows how the program got here. Click a line in it to look at the caller. The API and the store each have their own part of the list.
- **Debug Console** at the bottom runs an expression, such as `quantities.First()`. It also shows the SQL that the API sends to the database.

## Follow one order

Place breakpoints on these lines, click **Order one**, and press `F5` to go from one to the next.

| Where | Line | What to look at |
| --- | --- | --- |
| [orders.ts](../storefront/src/api/orders.ts), `orderOne` | `const order = await placeOrder(…)` | `id`: the browser makes it up, so that sending the order twice cannot place two |
| [OrdersModule.cs](../src/NextAurora.Orders/OrdersModule.cs), `MapPut` | `if (request.FindProblem() …)` | `request`: a bad one is refused here, before the database is asked anything |
| [PlaceOrder.cs](../src/NextAurora.Orders/Features/PlaceOrder.cs), `HandleAsync` | `var quantities = …` | `customerId`: it comes from the sign-in, and not from the request |
| The same file, `PlaceAsync` | `var products = await stock.ReserveAsync(…)` | `F11` goes into the Catalog module, which locks the products and takes the stock |
| The same file, `PlaceAsync` | `var order = Order.Place(…)` | `products`: the names and prices come from the database |
| The same file, `PlaceAsync` | `await transaction.CommitAsync(ct)` | Nobody else can see the order or the new stock until this line has run |

For a cancellation, start in `CancelAsync` in [CancelOrder.cs](../src/NextAurora.Orders/Features/CancelOrder.cs).

### Five seconds inside a transaction

From `BeginTransactionAsync` to `CommitAsync`, the order holds a lock on its products. PostgreSQL ends a transaction that says nothing for five seconds, so that a frozen function cannot block other customers. It cannot tell a frozen function from you reading a variable.

So if you wait longer than that between those two lines, the next database call fails, and the API answers with a 500 error. Nothing is saved. The store then sends the same order again, up to two times, and your breakpoints stop the program again.

This is what to do:

- Look around for as long as you like before `BeginTransactionAsync`.
- After it, use one breakpoint at a time: stop, look, and press `F5`. Every call to the database starts the five seconds again.

## Look in the database

```bash
docker compose exec database psql -U postgres nextaurora -c 'SELECT "Id", "Total", "PlacedAt", "CancelledAt" FROM orders."Orders" ORDER BY "PlacedAt" DESC LIMIT 5'
```

`docker compose down --volumes` deletes your local data, and the next start creates the sample products again. Use it when you have run out of stock, or have reached the limit of five of each product. Cancelling an order helps too.

## Debug a test

Often faster than clicking. Open a test, such as `One_customer_cannot_take_everything` in [OrderEndpointTests.cs](../tests/NextAurora.Tests/OrderEndpointTests.cs), place breakpoints in it or in the code it calls, and choose **Debug Test** above its name. It uses a database of its own, so your local orders stay as they are. The five seconds count here too.

## When it does not start

| What you see | Why | What to do |
| --- | --- | --- |
| `Cannot connect to the Docker daemon` | Docker Desktop is not running | Start it, wait until it is ready, and press `F5` again |
| Only the API starts, and no browser opens | **API** was chosen, not **Store and API** | Choose **Store and API** in the list |
| `Port 5173 is already in use`, or `address already in use` for 5080 | An earlier start is still running, or another program uses the port | `lsof -nP -iTCP:5173 -sTCP:LISTEN` names the program, with the port from the message. Stop it |
| Chrome opens without your bookmarks | Nothing is wrong. VS Code uses a separate profile for debugging | |
| Chrome opens with a white page | An old copy of Chrome is installed or still running | Quit every copy of Chrome, keep only the newest, and press `F5` again |
| The store says that it couldn't load the products | The API stopped or has not started | Look for a red line in the API's Debug Console |
