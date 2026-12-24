# Identify expected behavior from past fixes

Start with the component or incidents the user named. Use
`git log --oneline -- <paths>` to find candidate fixes. Read each relevant
diff with `git show <commit>`. Check the incident report and regression
tests for the triggering sequence, the wrong result, and the intended result.

Group fixes by the behavior they restore, even across files. Keep the commit or
test that supports each example. Check whether later changes revised the
requirement. Separate concerns that have different lifetimes, such as retries
within a call and cancellation across calls.

## Review one concern at a time

Show the user the expected behavior, the evidence for it, and a [type sketch](../modeling/index.md#choose-domain-types)
together. Include what starts, preserves, and resets the state. Flag any
conflict that changes the expected result. Get one approval for the expected
behavior and types before writing logic.

For example, a call allows two retries across both kinds of timeout.
Use `type Timeout = Silence | TimeLimit` and one retry count per call.

- Try `Silence`, then `TimeLimit`, then `Silence`. Expect three requests
  in total and a timeout error.
- Insert a reminder between attempts. Expect the same count and error.
- Start another call. Its first timeout should trigger a retry.

Follow the [modeling steps](../modeling/index.md#shared-modelling-spine)
with the agreed types. Keep the original sequence for replay. Use seeded
random samples to vary the events around each boundary.
