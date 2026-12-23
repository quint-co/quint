# Derive tests from a design

Use the [requirements guide](../modeling/from-requirements.md) to extract
the operations and assumptions. Cite the design decision behind each
expected effect. If two sources disagree, show the user a sequence that
would give different results and ask which result to expect.

For each requirement, pick a starting state, an input the test can supply, and
an effect the test can observe. Include a case on each side of a limit.
If the design promises an error for an invalid request, let the model
issue that request and predict the error.

Build the [model](../modeling/index.md#shared-modelling-spine) for the
agreed scope. Map each example to the API. If an operation is missing,
name it and run the affected cases against the model alone. Report those
cases separately from tests that exercised the implementation.
