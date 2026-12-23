# Keep the investigation resumable

Create a run directory under `.quint/investigations/`, as
[the file layout](../artifacts.md) describes. Link it at startup. Leave the target implementation unchanged.

## Keep working notes

Record the source revision, relevant local changes, scope, and explicit
limits in `investigation.md`. Only the lead updates this file. Track each
interaction in a row and update it at each milestone.

| Interaction | Contract | Owner | Activity | Evidence | Outcome |
| --- | --- | --- | --- | --- | --- |

Keep the outcome pending during active work. Record candidates separately
if an interaction yields several. Distinguish confirmed, reproduced and
awaiting review, ruled out, checked without a finding, and blocked.
If sampling misses a scenario, record the coverage gap. Ruling out a
candidate requires evidence against its trigger or interpretation.

Give each component a subdirectory with `model.qnt` and `findings.md`.
Save traces and logs under `traces/`, API tests and output under
`reproduction/`, and smaller models and rechecks under `reduced/`
as needed. Link these files from the working notes.

## Summarize the evidence

Write `report.md` in the run directory. Include the revision, scope,
assumptions, bounds, observation results, and links to models and logs.
Explain model corrections and rechecks. Group findings by cause.

For each reproduction, give the source locations, trigger, expected and
actual results, command, test output, and review status. If no test
reproduced a bug, say so. Explain the stopping reason and list pending
work, missing dependencies, and schedules the tests could not force.
Link the report in the final response.
