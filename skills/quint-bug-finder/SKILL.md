---
name: quint-bug-finder
description: >
  Find correctness bugs in concurrent or distributed code with Quint.
  Use when the user wants to investigate implementation failures such as
  lost updates, duplicate work, or inconsistent replicas. Model the code,
  check invariants, and try to reproduce each finding in a local test.
---

# Find implementation bugs with Quint

Start with the component and failure the user cares about. If the scope is broad,
choose one interaction and explain why it could fail. Record the source revision
and relevant local changes. Keep models, logs, and reproduction tests in an
isolated workspace. Leave the target implementation unchanged.

## Identify a promise the code makes

Read the callers, tests, and documentation. Cite the source of the promise.
For example, if a client can retry a timed-out request with the same ID,
check whether the service promises to apply its effect at most once.

Follow the operation through the code. Record where it reads and writes shared
state, releases locks, waits, or commits data. Identify what another actor can
do between those points. Check which failures and retries the callers allow.

## Model the implementation

Reuse a relevant model if it matches the source. Otherwise use the state and
action guidance in [quint-modeling](../quint-modeling/SKILL.md).
Map each action to source locations. Preserve the actual guards and atomic
steps, even where they appear to violate the promise.

For example, if the code checks a request ID and commits its effect in
separate transactions, let two workers pass the check before either commits.
Count committed effects per ID independently of the set of processed IDs.
That set alone hides duplicate commits.

Start with the smallest finite configuration that permits the interaction.
Record bounds, assumptions, and omitted behavior. Express the promise as an
invariant. Declare an observation for the conditions that exercise it.
For example, `observation bothChecksPassed = workersPastCheck.size() == 2`
records when both workers have passed the check.

## Check reachability and safety

Use [quint-verification](../quint-verification/SKILL.md) for all checks and
rechecks. Give it the model, properties, and goal of finding reachable
counterexamples. Follow its workflow to run probes, recommend a method and
backend per property, agree on the plan with the user, and run the checks.

Check whether the run reached each observation. A simulation can miss a
reachable state. If a guard blocks the scenario, check it against the source.
Record any gaps in coverage.

Keep violation traces from probes and runs. A failed induction step can
start in an unreachable state. Require a trace from an initial state before
calling it a reachable violation.

## Investigate each candidate

1. Reduce the counterexample to the steps needed for the failure. Map each
   step back to the code. Check the initial state, guards, and ordering
   against the actual synchronization and caller behavior.
2. If the model allows an impossible step or the property misstates the
   contract, cite the evidence. Correct the model or property and rerun the
   affected checks. Preserve every requirement the source supports.
3. For each remaining candidate, including those found by reading code,
   try a local regression test through the real API. Use existing test
   controls to arrange the schedule. Avoid instrumentation and trace replay.
   Compare a normal run with the suspected schedule. Assert the observable
   consequence, such as two committed effects for the same request ID.
4. If the test exposes a modeling error, correct it and check again.
   If the test cannot force the schedule or gives inconclusive results, record
   what remains uncertain. Keep investigating the other candidates.

## Report the evidence

For each reproduced bug, give the source locations, trigger, expected and
observed results, and the command that reproduced it. Link the test and output.
Separate unconfirmed findings from candidates ruled out by source evidence.
Explain any model corrections and the results of rechecking.

Include the revision, scope, assumptions, bounds, observation results, and paths
to the model and logs. Explain what blocked any unfinished checks. If no test
reproduced a bug, say so. Leave fixes for a separate request.
