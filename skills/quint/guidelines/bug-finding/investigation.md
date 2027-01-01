# Coordinate the investigation

The lead owns scheduling, user updates, and shared notes. When the host
and project permit delegation, start a worker for each independent component
up to the available limit. Queue the rest in priority order. Fill free slots
as workers finish. If delegation is unavailable, explain why and work through
the same list sequentially.

Give each worker its component directory, revision, interactions, and
contract sources. Assign the worker the [model checks](model-review.md)
and [replays](reproduction.md) for that component. Keep its writes inside
its directory. Ask it to send the model summary before expensive checks
and to report check starts, exits, counterexamples, blockers, and evidence
paths as they occur.

Run expensive checks one at a time by default. Have workers request a turn
from the lead before launching a checker. Release the turn when the process
exits. Other workers can inspect code, model interactions, or replay cases
in parallel.

Assign a different reviewer to each worker's proposed confirmations.
Use a free slot or ask a worker on another component. Record the verdict
and evidence. If independent review is unavailable, keep the result at
`reproduced, awaiting review`.

## Resume a run

Read the working list and component notes. Check the revision and local
changes against the recorded source. Recheck affected evidence if the
source changed. Query the host for active workers and processes before
reporting activity or restarting a check. Recover completed results from
logs. Requeue interrupted checks and revisit blockers when conditions change.
