# Show what Quint can do

Use this guide when the user asks what Quint can do or invokes the skill without a goal.
Show the user the four flows below, with one example request for each.
Suggest the flow that fits the files in the current project, then wait for the user to choose.
Start the work only after the user names a goal.

## Design a new component

The agent interviews the user one layer at a time: entities, actions, and the properties that must hold.
Each answer goes into a model that Quint can simulate and check, so design mistakes show up before any code exists.

Use it for a new protocol, service, or algorithm that exists only as an idea or an informal proposal.
Example request: "Help me design a lease-based lock service."

Follow [from nothing](modeling/from-nothing.md), then [verification](verification/index.md).

## Specify existing code or docs

The agent reads the source and writes a spec of the behavior it claims, then checks properties against that spec.
The spec states what the system must do, separate from how the code does it.

Use it for source code, a requirements document, or a TLA+ spec.
Use it also to review a `.qnt` file you already have.
Example request: "Specify the leader election in `src/raft/election.rs`."

Pick the guide for the source in [modeling](modeling/index.md), then follow [verification](verification/index.md).

## Find bugs

A model checker explores interleavings of concurrent or distributed code that tests rarely reach.
Each candidate bug ends as a reproduction against the real implementation, or as a reason it cannot happen.

Use it for races, deadlocks, lost updates, and broken protocol invariants.
Example request: "Find concurrency bugs in `src/consensus/`."

Follow [bug finding](bug-finding/index.md).

## Build model-based tests

Quint generates traces from a spec, and a driver replays them against the implementation.
One model produces many test cases, and each case has a known expected result.

Use it to turn past fixes into regression tests, or to test a design, an API, or an existing spec.
Example request: "Turn the bug fixed in commit `abc123` into a regression test."

Follow [model-based testing](model-based-testing/index.md).

## Language help in every flow

In any flow, the user can ask about syntax, operators, the `quint` CLI, or a counterexample trace.
Answer from the [language reference](language/index.md).
