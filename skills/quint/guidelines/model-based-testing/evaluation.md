# Check what the suite catches

Run the sampled cases and any fixed replays against the current code
with the project's test runner.

For a known regression, you can also replay the same trace on the revisions
immediately before and after the fix. Check that the test fails at the
expected assertion before the fix and passes afterward. If either revision
is unavailable or incompatible with the test, skip the comparison and
report that you couldn't verify whether the suite catches the original bug.

Inspect nearby scenarios in the samples. For a per-call retry limit, check
when the retry count resets. A reminder preserves the budget within a
call. Starting another call restores it.

## Diagnose the first difference

Save the trace in the run directory and record the first failing step, its inputs, and the
expected and actual effects. Check the evidence for the expected result before
assigning the cause.

- **Driver**. Check input decoding, mock timing, state resets, and how the
  driver reads effects.
- **Model**. Check the action's guards and updates against the requirement.
- **Implementation**. Confirm the real API violates the requirement for
  the same inputs.
- **Unclear requirement**. Show the conflicting outcomes and ask which
  one the user expects.

Drop the steps after the first difference. Remove earlier steps only
when the shorter sequence still runs and reproduces the same cause.
Once you confirm the expected result, save the reduced sequence as a
[fixed replay](trace-generation.md#preserve-a-fixed-replay).
After a correction, rerun the replay and the sampled suite.

## Report the result

Give the test command, seed, bounds, actual case count, and runtime.
List which interactions ran, which regressions the suite missed, and
which cases you skipped or could not reach. Include the shortest replay
and the first difference for each failure.
