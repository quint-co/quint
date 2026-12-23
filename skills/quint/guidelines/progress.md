# Show what Quint is checking

Start with the question and scope. When the model is ready, link it and
name the property, assumptions, and bounds. Tell the user when a check
starts, a result changes the investigation, or a blocker affects coverage.
For a single check, a sentence usually suffices.

For parallel work, refresh a short table at milestones. This example uses
illustrative data.

| Component and question | Worker | Activity | Evidence |
| --- | --- | --- | --- |
| Cache: Does a peek change recency? | Ada | Reviewing the model | Two keys, one reader |
| Retries: Does a reminder reset the budget? | Lin | TLC running | 12 seconds elapsed |
| Archive: Does a read return the last write? | Unassigned | Queued | Waiting for a worker |

Check worker and process status separately. A worker may be reading code
while the checker is idle. Say a check is running only after observing a
live process. If you lose contact, report the last observation and mark
the current status unknown. Report only measured times and counts.

When a check ends, give its result and link the trace or log. Distinguish
simulated traces from cases that reached the implementation. If a command
fails or you interrupt it, explain which question remains open and name
the next check.

Answer status requests in a progress update and resume work. If nothing
is running, say so. End the turn when the work finishes, the user stops
it, or further progress requires user input.
