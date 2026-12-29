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

| Tests | Before the review | After it |
| --- | --- | --- |
| .NET | 93 | 118 |
| Store | 61 | 82 |

[Every change since the review](https://github.com/emeraldleaf/nextaurora-aws/compare/e538243...main) shows the code itself.

## Still open

What is known and not fixed yet is in the [open issues](https://github.com/emeraldleaf/nextaurora-aws/issues). What was left out on purpose is in the README, under [Security](../README.md#security).
