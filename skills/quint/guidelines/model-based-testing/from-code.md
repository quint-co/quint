# Identify the API contract

Use the [code modeling guide](../modeling/from-code.md) to identify
operations, state, and points where another actor can intervene.
Find evidence for the expected effects in the public contract, examples,
and tests. Copying a branch into the model can reproduce the same bug.

Choose a sequence that makes hidden state observable through the API.
For example, suppose a cache promises that only a regular read updates
recency. Fill a two-entry cache with A and B, in that order. Peek at A,
then insert C. Expect eviction of A. Repeat with a regular read of A
and expect eviction of B.

If the evidence leaves the outcome open, ask the user to confirm the
expected result before writing an assertion. Follow the [modeling steps](../modeling/index.md#shared-modelling-spine).
Record which inputs the test can control and which effects it can check.
