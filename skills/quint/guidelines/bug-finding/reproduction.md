# Reproduce and review each candidate

For each candidate, including those found by reading code, identify the
shortest schedule that still triggers the failure. Map each step to the
source. Check the initial state, guards, ordering, and synchronization
against the real caller. If the model permits an impossible step or the
property misstates the contract, cite the evidence. Correct the model or
property and [repeat the checks](model-review.md#check-reachability-and-safety).

## Replay through the real API

Run a baseline and the suspected schedule against the implementation at
the recorded revision. Use existing test controls to force the schedule.
Leave production code free of instrumentation. List any substitutes and
what they control. Keep the finding at **candidate** if a substitute
decides the result, the test reimplements the target, or the schedule
remains uncertain.

Assert the observable consequence. For example, record the time spent in
each wait and compare the total wait with the caller's deadline. Seeing
the original timeout argument on the second call proves little if the
first wait took zero time.

Save the command, baseline, expected result, actual result, and raw output
alongside the test. Report a successful reproduction to the lead. If the
test exposes a model error, correct it and rerun the affected checks.

## Request independent review

Have an independent reviewer examine the contract, source revision,
schedule, test, and output. Ask them to challenge the explanation and
record their verdict with the evidence. Mark a finding **confirmed** only
after the reviewer verifies the reproduction and agrees it violates the
contract. If review is unavailable, report **reproduced, awaiting review**.
Investigate objections and send corrected evidence back for review.
Group variants that share a cause. Continue other work while review runs.

## Reduce the model after reproduction

Keep the original model, counterexample, and test together. Work on a copy.
Shrink input domains and remove unrelated behavior first. Preserve the
[domain types](../modeling/index.md#choose-domain-types) and operations
that explain the failure. For queued callbacks, keep enqueue, removal,
and dispatch visible. Preserve the order and number of callbacks.

After each reduction, repeat the verification checks. Keep the change only
if a trace from the initial state shows the same cause and observable
failure. Leave room for variations in the inputs or schedule.

For a confirmed bug, pass the reduced model, failing inputs, schedule,
contract source, and reproduction command to
[model-based testing](../model-based-testing/index.md). Resume the
investigation with the next pending interaction.
