# Find implementation bugs with Quint

[Survey the target](survey.md) and state the scope. Open or resume the
[investigation notes](reporting.md). Show the run directory and follow
the [progress guide](../progress.md) throughout the run.

## Work through the list

1. [Assign independent components](investigation.md) and start the available workers.
2. For each interaction, [model and check the implementation](model-review.md).
   [Investigate each candidate](reproduction.md), including those found while reading code.
3. Record the evidence as it arrives. Arrange independent review for each
   reproduction. Resume pending work after each finding, reduction, or
   handoff to model-based testing.
4. If a check fails to run, try available alternatives within scope. Record
   the blocker for that check and continue unrelated work.

## Finish the selected scope

Before ending, check the list against active jobs and outstanding reviews.
Continue until each interaction has evidence for its outcome and you have
exhausted available alternatives for blocked work. If the user stops the
investigation or an explicit budget expires, preserve pending work for resume.

[Report the results](reporting.md) and explain why the investigation ended.
Leave fixes for a separate request.
