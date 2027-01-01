# Choose what to investigate

Follow the user's scope and limits. For a specific failure, trace the
interaction the user described. For a broad request, survey the main
operations, their callers, tests, and relevant past fixes. Select a bounded
set of interactions across the components that matter to users.

Rank interactions by the consequences of failure and the evidence that a
failure can occur. For example, in a database, check how a flush affects
log retention before investigating a helper with no known callers.

For each interaction, cite the source of the promise. Trace where the code
reads and writes shared state, releases locks, waits, or commits data.
Identify what another actor can do between those points. Check which
failures and retries callers allow.

Show the user the component, property, and reason for each choice. State
what falls outside the investigation. Proceed with this scope unless a
question about the intended behavior changes the verdict.
