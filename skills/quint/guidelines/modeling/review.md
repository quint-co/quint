# Review — auditing an existing Quint spec

Audit a finished `.qnt` spec when the user requests a review or Step 7 calls
for a full audit. Report the findings and propose fixes before making any edits.

Review does not introduce a new rulebook. **It checks a finished spec against the same discipline
the modeling guide teaches for building one** (the spine, Steps 1–7, and the Conventions). So the
structural pass below is mostly "did the spec follow the rules already stated above?" — this file
points back to them rather than restating them. The genuinely review-only part is the **runtime
checks** (you have to *run* the spec) and the **report format**.

For language/operator questions that come up while reviewing, defer to the [language reference](../language/index.md) as usual.

## Preparation

1. List the state variables, pure definitions, actions, invariants,
   observations, temporal properties, and assumptions.
2. For the runtime checks, drive the spec: `quint -r <spec_path>::<ModuleName>` then run `init`,
   or use `quint run`.
3. Run **all** checks, record **pass / warn / fail** for each, print the report only at the end.

## Structural checks — does the spec follow the build discipline?

Each row is a rule from the spine; the spec passes if it followed it, warns/fails if not. Re-read
the referenced step if you need the rationale — don't reinvent it here.

| Check | Rule (where it's taught) | Fail / warn when |
|---|---|---|
| **Guarded actions** | Step 4 — logic in `pure def`s, guard lifted into the action | an action carries business logic beyond the guard + assignments, or uses a no-op fallback instead of being disabled |
| Domain types | [Choose domain types](index.md#choose-domain-types). Keep meaningful IDs, arithmetic, and text. | Strings or numeric codes stand for alternatives, a sentinel marks absence, or an input repeats a variant field. |
| Event history | Compare the model with the ordering and counts the property needs. | A collection drops duplicates or loses the order of callbacks. |
| Model granularity | Check which interactions matter to the properties and scenarios in scope. | Fail if you can name a relevant execution the model excludes. Warn if you can explain why merging states or steps leaves the set of relevant outcomes unchanged. |
| Reusable actions | Vary the input or schedule through the same operations. | An operation hardcodes the test sequence or the known failure. |
| Independent checks | Derive expected effects from the contract. | Both sides repeat the same computation. |
| **Record grouping** | Step 2 — group cohesive state into a record | several `var`s describe one entity but aren't grouped |
| Action coverage | Step 5. Check observations for each major action with `quint run`. | Report missing observations and zero hits as coverage gaps. Use `--observation` to inspect a matching trace. |
| **Non-trivial invariants** | Step 5 — at least one real protocol property | every invariant is a type/bounds check, or an invariant references no `var` (a tautology) |

Anything that **fails** here is a correctness or value problem; a **warn** is a judgement call to
raise with the user.

## Runtime checks — these need you to *run* the spec (review-only)

- **C-init — `init` assigns every `var`.** Run `init`; every declared `var` must be assigned.
  - Fail: `init` returns `false` / errors (quote it), or a `var` is unassigned.
- **C-step — every `var` updated in every action.** A missing `var' = ...` is a silent stutter
  bug. Warn per gap: "Did you mean `<var>' = <var>`?"
- **C-step-complete — a `step` using `any { ... }` exists and includes all major actions.**
  Warn if missing, or if an action exists but isn't in `step`.
- **R1 — invariants hold at `init`.** Evaluate each invariant after `init`.
  - Fail: invariant `<name>` is `false` at init — either `init` is wrong or the invariant is too
    strong.
- **R2 — no counterexample after each action.** Fire each action reachable from init, re-check all
  invariants.
  - Fail: invariant `<name>` violated after `<action>` — show the state at violation.

> R1/R2 are bounded checks driven from `init`, not a proof. A *violation* is conclusive (the spec
> does break the property); the *absence* of one across what you ran is **not** — report it as "no
> counterexample observed in the runs executed," never "the invariant holds." Use `quint run` for review.
> See [simulation results](../language/simulations.md) for how to report coverage.

## Report format

Print after all checks complete:

```
── Spec review: <filename> ──────────────────────────────────

Structural (vs the build discipline)
  thin actions                  [✓ / ⚠ list actions with logic]
  domain types                  [✓ / ⚠ codes, sentinels, or repeated inputs]
  event history                 [✓ / ⚠ lost order or duplicates]
  model granularity             [✓ / ✗ missing interaction / ⚠ unnecessary detail]
  reusable actions              [✓ / ⚠ fixed scenario]
  independent checks            [✓ / ⚠ circular expectation]
  record grouping               [✓ / ⚠ list ungrouped vars]
  observations per action       [✓ / ✗ none / ⚠ missing or zero hits]
  non-trivial invariants        [✓ / ✗ all structural / ⚠ tautologies]

Runtime
  init assigns all vars         [✓ / ✗ error]
  var assignment per action     [✓ / ⚠ list gaps]
  step exists & complete        [✓ / ⚠ missing or incomplete]
  invariants hold at init       [✓ / ✗ list violations]
  no counterexample after acts  [✓ / ✗ <action> broke <invariant>]

── Top issues ─────────────────────────────────────────────
  1. <most important finding + concrete fix>
  2. <second>
  3. <third>

── Suggested next steps ───────────────────────────────────
  1. Confirm the intended behavior for each failure
  2. Stress-test flagged scenarios with `quint run` / the REPL
  3. `quint run --invariant <name>` to sample (offer `quint verify` only if the user wants
     exhaustive model checking — it is not part of the review itself)
```

## After the report

For each failure, confirm the intended behavior with the user before
changing the model or its contract. Ask which warnings to address, including
the options to select all or none. Address only the warnings the user selects.
Follow the project's permission rules for every edit.
