# Generate random traces and replay known cases

## Sample the model

Define `init` and `step` in the spec, for example `.quint/specs/payments/payments.qnt`. Give each branch of `step` a named
action the driver can dispatch. Choose small input domains that let the
same interaction recur. For example, let a retry use a fresh or repeated ID.

Use seeded random simulation for generated cases. Set the step bound high
enough to reach the longest interaction of interest. With `--seed`, Quint
defaults to one sample. Set `--max-samples` at least as high as `--n-traces`.

For an Informal Trace Format (ITF) driver, export to a new run directory under `.quint/mbt/`.

```sh
out=.quint/mbt/2026-12-23-retries/traces
mkdir -p "$out"
quint run .quint/specs/payments/payments.qnt --mbt --seed 42 --max-steps 30 --max-samples 50 \
  --n-traces 50 --out-itf "$out/case_{seq}.itf.json"
find "$out" -name 'case_*.itf.json' | wc -l
```

Count the traces Quint wrote. The simulator can stop early.
If the connector runs Quint directly, inspect the cases it replays.

Check which combinations occurred. For example, look for a reminder
between two kinds of timeout in the same call. If a combination is missing,
try another seed, more samples, or longer traces. Report remaining gaps.
Random samples cannot establish exhaustive coverage. For separate property
checks, follow [verification](../verification/index.md).

## Preserve a fixed replay

For a known regression or a reduced failure, put the exact schedule in a
named `run` in `payments_test.qnt` beside the spec. Import `payments.qnt` and use the same actions
as `step`. If two requests with the same ID caused two debits, keep both
requests and expect one debit.

For an ITF driver, export the run by name. Replace `retryTest` with its name.

```sh
quint test .quint/specs/payments/payments_test.qnt --match '^retryTest$' --out-itf "$out/retry_{seq}.itf.json"
```

Inspect the trace for action names and inputs. If the trace omits them,
record the call in the test model for both fixed and sampled cases.
For example, declare `type Call = Init | Charge({ id: int })` and
`var call: Call`. Set `call' = Init` in `init` and
`call' = Charge({ id: i })` in `charge(i)`. Assign `call'` in every action.
