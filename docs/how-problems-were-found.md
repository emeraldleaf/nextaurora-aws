# How the problems were found, and what that says

Two reviews found 35 problems in a version that passed all of its tests, its linters and the automatic review of its pull requests. The tests ran 99% of the store's lines. This page asks why none of that found them, and what to do earlier next time. The problems and their fixes are in [What was found, and what changed](what-changed.md).

## What found them

| | What it did | What it found |
| --- | --- | --- |
| **First review**, December 28 | Four agents read the whole project, tried things out, and broke the code on purpose to see whether a test notices | 28 problems, [#37 to #64](https://github.com/emeraldleaf/nextaurora-aws/issues?q=is%3Aissue+created%3A2026-12-28T06%3A00%3A00Z..2026-12-28T09%3A00%3A00Z+sort%3Acreated-asc) |
| **Second review**, December 29 | One agent read the store only, in the same old version and without knowing the first list. A second agent then tried to prove each finding wrong | 7 more: [#68](https://github.com/emeraldleaf/nextaurora-aws/issues/68), which was thought to be harmless in Chrome, and [#83](https://github.com/emeraldleaf/nextaurora-aws/issues/83) to [#88](https://github.com/emeraldleaf/nextaurora-aws/issues/88) |

The second review was a test of the method, with the rule for counting written down first. Of 8 store problems that were known by then, it found 6 and missed 2. So one review is not enough to say that nothing is left. Neither are two: using the fixed store with only the keyboard showed three more problems, which [#91](https://github.com/emeraldleaf/nextaurora-aws/pull/91) fixes. They are not in the numbers below.

## What kind of problems they were

| Kind | How many | What would have found it earlier |
| --- | --- | --- |
| **Something happens at another moment than expected:** a fast, late or lost answer, no network, a session that ends, the Back button, two deployments at once | 13 (#41 to #46, #49, #51, #68, #83 to #86) | Asking "what if" for each step of the plan, before the code |
| **A sentence in a document is not true,** or leaves something out | 10 (#48, #57 to #64, #88) | A test or a command behind every number, and behind every "never", "always" and "only" |
| **Rights and settings of the platform** | 6 (#37 to #40, #50, #52) | Reading the provider's documentation for each part, and keeping what it says |
| **No test would notice a mistake** | 5 (#53 to #56, #87) | Breaking the new code on purpose, one line at a time |
| **Accessibility** | 1 (#47) | Using the page with the keyboard only |

## What this says about how it was built

**The problems were where the plan was silent.** Before sign-in and ordering were built, there was a written plan with eleven points. For the server it said what happens when a connection drops, when two customers want the last item, and when the same order comes twice. The first review looked at that transaction closely and found nothing wrong in it. For the browser there was one point. It said nothing about signing out, about a session that ends, or about an answer that is fast, late or lost. Ten of the 13 problems of the first kind were in the browser.

**The tests had the same blind spots as the code.** The test for a double click used a slow answer, because the code was written for a slow answer. With a fast one, a double click placed two orders. And 18 ways to break the store passed all of its tests, although those tests ran nearly every line.

**One try is not a test.** Issue #68 first said that Chrome does not bring a signed-out page back. That came from one try, from the only page where it is true.

**A fix can cause the next problem.** The fix for #42 took away a wrong message, and with it the only sign that an order had not been confirmed (#85). And the first idea for #45, to forget the order's ID when signing out, would have let the same customer order twice. In [#91](https://github.com/emeraldleaf/nextaurora-aws/pull/91), the order button keeps the keyboard's focus. On its own, that would have let a held Enter key order again and again ([#90](https://github.com/emeraldleaf/nextaurora-aws/issues/90)), so both are fixed together.

**Written rules find what somebody has met before.** The project keeps its lessons in [okl](https://github.com/emeraldleaf/okl), and new code is checked against them. They covered 3 of the first 28 problems. That is what a list of lessons can do, and the reason for the questions below.

## What is different now

- A fix starts with a test that fails, and ends with breaking the new code to see that a test notices.
- A finding counts after somebody has tried to prove it wrong.
- What was learned is a lesson in the repository: 90 before the first review, 112 now.
- From the next feature on, the plan answers these questions for the browser as well as for the server, and names a test for each answer:

| For everything that is sent | For everything that is remembered | For everybody who uses it |
| --- | --- | --- |
| What if the answer is faster than the next click? | What if the page is loaded again, or left and brought back? | What if the session ends in the middle of it? |
| What if it comes late, or never, although the work was done? | What if there is a second tab? | Who is next at this computer? |
| What if it is sent twice? | What if it is one more than the limit? | What if they only use the keyboard? |
| What if there is no network? | Who forgets it, and when? | What do they read when it fails? |

The last point is new, so there is no result to show for it yet.
