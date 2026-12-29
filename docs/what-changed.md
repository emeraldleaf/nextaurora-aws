# What was found, and what changed

The first version went live on December 26, 2026. This page lists the larger problems found since then: how it was, how it is now, and where to check it. The issues link to the old code and say on what input it failed. The pull requests say how the fix was tested.

## Found by building and using it

| Before | After | Where |
| --- | --- | --- |
| The first product request after a quiet period took 8.1 seconds, and the function stops at 10 | 2.3 seconds. The app is compiled before it is deployed (4.8 seconds), and has twice the memory | [#5](https://github.com/emeraldleaf/nextaurora-aws/issues/5) with every measurement, [#7](https://github.com/emeraldleaf/nextaurora-aws/pull/7), [#9](https://github.com/emeraldleaf/nextaurora-aws/pull/9) |
| A search for a null character gave a 500, so anybody could set off the alarm | It gives a 400 | [#4](https://github.com/emeraldleaf/nextaurora-aws/pull/4) |
| A function that froze halfway through an order kept the product locked. RDS allows that for 24 hours | PostgreSQL ends the transaction after 5 silent seconds and frees the product | [b633857](https://github.com/emeraldleaf/nextaurora-aws/commit/b633857) |
| Loading the page again showed "Sign in" to a customer who had just signed in | They stay signed in, and tokens are still kept in memory only | [#21](https://github.com/emeraldleaf/nextaurora-aws/pull/21) |
| One customer could order the whole stock | 5 of each product for each customer, also when many orders arrive at once | [#24](https://github.com/emeraldleaf/nextaurora-aws/pull/24), [#26](https://github.com/emeraldleaf/nextaurora-aws/pull/26) |
| The ID in an error message was in none of the logs | One ID leads from the customer's screen to every line about that request | [#30](https://github.com/emeraldleaf/nextaurora-aws/pull/30) |

## Found in a review

On December 28, the whole project was reviewed as it was at [`e538243`](https://github.com/emeraldleaf/nextaurora-aws/tree/e538243): the code, the Terraform, the tests, and what the documents claim. Claude Code did the reading and tried the problems out where that was possible. Each issue says whether it was reproduced or only found by reading.

It found 28 problems, [#37 to #64](https://github.com/emeraldleaf/nextaurora-aws/issues?q=is%3Aissue+created%3A2026-12-28T06%3A00%3A00Z..2026-12-28T09%3A00%3A00Z+sort%3Acreated-asc). 26 were fixed by the next day. These are the ones that say most about the project:

| Before | After | Issue |
| --- | --- | --- |
| **Security** | | |
| The API signed in to PostgreSQL as the owner of the tables, so a bug in any request could have dropped them | It has a user of its own, who can read, place orders and update four columns | [#39](https://github.com/emeraldleaf/nextaurora-aws/issues/39) |
| After signing out, a copy of the refresh token still worked for up to 8 hours | Signing out revokes it, in every open tab | [#40](https://github.com/emeraldleaf/nextaurora-aws/issues/40) |
| **Customers** | | |
| An order clicked without a network was sent later, with nobody watching | It is tried at once, and the customer reads that it failed | [#43](https://github.com/emeraldleaf/nextaurora-aws/issues/43) |
| After 50 newer orders that were cancelled, an open one dropped off the list, but still counted against the limit | When the list is cut, open orders come first | [#44](https://github.com/emeraldleaf/nextaurora-aws/issues/44) |
| **Running it** | | |
| When a database connection went silent, the second try started after 6 of the function's 10 seconds | After 4.5 seconds | [#49](https://github.com/emeraldleaf/nextaurora-aws/issues/49) |
| 0 of 7 stack traces in the logs named a file and a line | They do, and a test holds it | [#50](https://github.com/emeraldleaf/nextaurora-aws/issues/50) |
| Two merges close together could leave the older version live | A deployment stops when `main` has moved on | [#51](https://github.com/emeraldleaf/nextaurora-aws/issues/51) |
| **Tests** | | |
| Five ways to break the store passed all of its tests, and two ways to break the API | Each of them now makes a test fail. So do all 34 mistakes that were tried in the store | [#53](https://github.com/emeraldleaf/nextaurora-aws/issues/53), [#54](https://github.com/emeraldleaf/nextaurora-aws/issues/54) |
| The numbers for customers racing for the last items came from a run by hand, which nobody could repeat | The same run is a test: 32 orders sent at once to two copies of the app, for the last 12 items | [#57](https://github.com/emeraldleaf/nextaurora-aws/issues/57) |

## Found in a second review

On December 29, the store was reviewed once more, in the same old version, to see how much the first review had missed. It found most of the store's problems again, and these:

| Before | After | Issue |
| --- | --- | --- |
| After signing out, the Back button could show the page still signed in, and an order from it went through | The tab lets go of the customer before it leaves | [#68](https://github.com/emeraldleaf/nextaurora-aws/issues/68) |
| A double click placed two orders when the first answer came between the clicks. The README said that it could not | One order, with answers after 14 to 500 milliseconds | [#83](https://github.com/emeraldleaf/nextaurora-aws/issues/83) |
| "Ordered." could be about an earlier order that the customer had already seen | The next click orders another one | [#84](https://github.com/emeraldleaf/nextaurora-aws/issues/84) |
| A session that ended while ordering signed the customer out without a word | It says that the order was not confirmed | [#85](https://github.com/emeraldleaf/nextaurora-aws/issues/85) |
| "Sign in" was missing without an explanation when its settings could not be loaded | The header says so | [#86](https://github.com/emeraldleaf/nextaurora-aws/issues/86) |
| Ten more ways to break the store passed all of its tests | Each makes a test fail | [#87](https://github.com/emeraldleaf/nextaurora-aws/issues/87) |

Using the fixed store with only the keyboard then showed three more, all fixed in [#91](https://github.com/emeraldleaf/nextaurora-aws/pull/91):

| Before | After |
| --- | --- |
| After an order whose answer took a tenth of a second or more, and after a cancellation that failed, the keyboard started again at the top of the page | The focus stays where it was, or goes to the heading when the button is gone |
| Holding Enter on "Order one" placed a second order | One press is one order |
| A session that ended while cancelling signed the customer out without a word about the order | It says that the cancellation was not confirmed |

[How the problems were found, and what that says](how-problems-were-found.md) looks at all of them together.

| Tests | Before the reviews | After the first | After the second | After #91 |
| --- | --- | --- | --- | --- |
| .NET | 93 | 118 | 118 | 118 |
| Store | 61 | 82 | 92 | 97 |

[Every change since the first review](https://github.com/emeraldleaf/nextaurora-aws/compare/e538243...main) shows the code itself.

## Still open

What is known and not fixed yet is in the [open issues](https://github.com/emeraldleaf/nextaurora-aws/issues). What was left out on purpose is in the README, under [Security](../README.md#security).
