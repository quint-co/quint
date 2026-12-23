# Check what the model can reveal

Trace the operation through callers, tests, and documentation. Cite the
promise behind each property. Ask the user about an unresolved ambiguity
only if it changes the verdict.

## Model the interaction

Reuse a model if it matches the source. Otherwise follow the
[modeling guide](../modeling/index.md) for domain types, state, and actions.
Start with the smallest finite configuration that permits the interaction.
Map each action to source locations. Preserve the guards and atomic steps.
Check what another actor can do between reads, writes, lock releases,
waits, and commits. Include failures and retries the callers allow.

## Review the properties before checking

Express the safety contract as an invariant. Check that the state can
represent a violation. A single busy flag cannot distinguish one running
callback from two. Track which actors entered and left each callback.

Derive the trigger from the operations. For a timeout across two waits,
identify how a caller can spend time in both. Picking two arbitrary delays
can produce a schedule the queue never permits.

Declare an observation for each trigger. For example, if a request ID
check and a commit use separate transactions, observe whether both workers
pass the check before either commits. Count commits per ID independently
of the set of processed IDs. That set hides duplicate commits.

Before an expensive check, send the lead a link to the model and a short
summary for the user. Include the question, actors, actions, bounds,
assumptions, omitted behavior, and properties. Proceed with the checks.

## Check reachability and safety

Follow [Find reachable counterexamples](../verification/index.md#find-reachable-counterexamples)
for checks and rechecks. Pass the model, properties, and observations.
Check which observations the run reached. A simulation can miss a reachable
state. If a guard blocks the scenario, check it against the source.
Record any gaps in coverage.

Keep traces from probes and runs. A failed induction step can start in
an unreachable state. Require a trace from an initial state before calling
a violation reachable. [Investigate each candidate](reproduction.md).
