# Build model-based tests with Quint

Follow the [progress guide](../progress.md). Report how many traces Quint
generated and how many the driver replayed against the implementation.

Choose the guide that matches what the user wants to test. For a confirmed
bug with a reduced model from [bug finding](../bug-finding/index.md), go
straight to [the existing spec](from-spec.md). Put the spec, traces, and driver
tests where [the file layout](../artifacts.md) says.

| Starting point | Guide |
| --- | --- |
| Past fixes, incidents, or regression tests | [Identify expected behavior from past fixes](from-regressions.md) |
| A design document, RFC, or requirements | [Turn design decisions into test cases](from-design.md) |
| An implementation without a spec | [Identify the API contract](from-code.md) |
| A Quint spec or a reduced model and reproduction | [Map the spec to the implementation](from-spec.md) |

For each requirement, identify the evidence for it, when it applies, which inputs
the test controls, and which effects it can observe. Resolve questions that
change the expected result before writing assertions. Use a small executable
model for each concern.

## Run the suite

Follow the project's test layout and permissions for edits and dependencies.

1. Keep fixed examples in named runs. Use seeded random simulation to
   [generate traces](trace-generation.md) that test the same requirement
   with different inputs and event sequences.
2. [Build the driver](drivers.md) to replay each trace against the real API
   and compare the effects after each observable step.
3. [Evaluate the suite](evaluation.md) with the project's test runner.
   Report which scenarios ran, what remains untested, and where the first
   mismatch occurred.

Give the exact command to rerun the suite. For each failure, include the
expected and actual results and the seed or saved trace needed to reproduce it.
