# The store

The pages customers see, in React and TypeScript. [Run it locally](../README.md#run-it-locally) and [debug it](../docs/debugging.md) from the repository's root.

## Where things are

| Path | What it holds |
| --- | --- |
| `src/main.tsx` | The start: who the customer is on this machine or on AWS, and then the page |
| `src/App.tsx` | The frame around every page, and which address shows which page |
| `src/api` | Everything that talks to the API. `client.ts` sends a request, and `products.ts` and `orders.ts` say what can be asked |
| `src/customer` | Who is signed in. Only `CognitoCustomer.tsx` and its `settings.ts` know that this is Cognito |
| `src/components` | What is on the screen. Each test file is next to what it tests |

## How a click becomes an order

1. `OrderButton` takes an ID for the order from `orderIdFor`, which also keeps it in the tab's storage. A second click within a second of an order that went through is part of a double click, and does nothing. So does holding Enter after the first press.
2. `orderOne` sends it with a fresh token. If no answer comes, TanStack Query sends the same order again, up to two times. Without a network it tries at once too, and then says that it failed. In a tab that nobody is looking at, it waits with trying again until they come back.
3. The API has one order for each ID, so a repeated one changes nothing.
4. With an answer, the ID is forgotten, and the products and orders are loaded again, because the stock has changed.
5. Without one, the ID stays, even after a reload or signing out. The next click asks about the same order. Seeing the order under "Your orders" counts as an answer too. The ID is kept under the customer's own ID, because the next one in this tab must not use it.

## Decisions

| Decision | Why | What it costs |
| --- | --- | --- |
| TanStack Query holds everything that comes from the API. No component keeps a copy | A copy goes stale when the original is loaded again | One more library, instead of our own code for loading, repeating and refreshing |
| No Redux or other store for shared state | The customer is the only thing that several pages share, and React's context is enough for one | Would need another look when there is a cart |
| An Effect only for something outside React: a timer, the browser's address, title and focus, another tab, a trip to Cognito, or a line in the log. One more signs the customer out when the list of orders comes back refused | Anything else can be worked out while drawing, or belongs in the click | None |
| What is on the screen stays when loading it again fails, with a note above it | The answer to an order is next to its product. Without "Ordered.", a customer would click again, and that is a second order | The stock on the page may be old |
| An error while drawing stops at the page | React would otherwise remove the header too, and leave a white screen | A small class, because React has no hook for it |
| `react-oidc-context` and `oidc-client-ts` sign the customer in, not AWS Amplify | Sign-up, password and MFA are on Cognito's own pages, and for those AWS points to an OpenID Connect library. These two follow the standard, so another provider, such as Microsoft Entra ID, would need other settings and another sign-out. Amplify fits a store that draws its own sign-in form | The sign-out is our own code, with cancelling the token. Amplify brings both |
| Tokens stay in memory | Any script that gets into the page can read the browser's storage | A reload has to ask Cognito again. With real customers and payments, move the tokens to a server, behind a cookie that scripts cannot read |
| Prices and totals are shown as the API sent them | A total worked out here could differ from what the order says | None |
| All pages in one file of about 105 KB, compressed | Splitting would save little on four small pages | Split by page when one of them needs a large library |
| Folders by kind, not by feature | About twenty files, and each is easy to find | Split into `catalog` and `orders`, as in the API, when either gets a second page |

## Tests

```bash
npm test
npm run lint
```

The tests click and read like a customer: they find a button by its name, and check what the page then says. Only the network is made up, with [MSW](https://mswjs.io), so the real code for tokens, retries and loading runs. A request that a test did not expect makes it fail.

`npm test` also measures which lines ran, and fails below 95% of the lines or 90% of the branches. That finds code without a test. It does not say whether a test is any good, so break the code on purpose and see that the test fails.

`npm run lint` checks the types strictly, and all the rules that React recommends.
