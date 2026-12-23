# Quint CLI Reference

## Contents

- [Installation](#installation)
- [Commands Overview](#commands-overview)
- [`quint run` — Simulation](#quint-run--simulation)
- [`quint test` — Deterministic Tests](#quint-test--deterministic-tests)
- [`quint verify` with Apalache](#quint-verify--apalache-exhaustive)
- [Reading Output](#reading-output)
- [Verbosity Guide](#verbosity-guide)

## Installation

```bash
npm i @informalsystems/quint -g
```

---

## Commands Overview

| Command | Purpose |
|---|---|
| `quint` | Start REPL |
| `quint run` | Random simulation — find invariant violations fast |
| `quint test` | Run deterministic `run` tests |
| `quint verify` | Check properties with Apalache, TLC, or Veil. See [verification methods](../verification/methods.md). |
| `quint typecheck` | Type-check without running |
| `quint parse` | Parse and resolve imports only |
| `quint compile` | Compile to TLA+ or JSON IR |

---

## `quint run` — Simulation

Randomly walks the state space. Finds obvious violations in seconds.

```bash
quint run spec.qnt \
  --main MyModule \
  --invariant myInvariant \
  --max-steps 100
  # Without --seed, --max-samples defaults to 10000.
```

### Key flags

| Flag | Default | Effect |
|---|---|---|
| `--main` | filename | Module to use |
| `--invariant` | `true` | Invariant name or expression to check |
| `--invariants` | `[]` | Space-separated list of invariant names (all checked with AND) |
| `--observation` | None | Stop at the first trace that reaches the target |
| `--max-steps` | 20 | Max steps per trace |
| `--init` | `init` | Name of the init action in the module |
| `--step` | `step` | Name of the step action in the module |
| `--max-samples` | 1 with `--seed`, 10000 otherwise | Max number of runs before giving up |
| `--seed` | random | Seed for reproducibility |
| `--verbosity` | 2 | Output detail, **0–5**: 0=silent, 1=pass/fail, 2=example trace, 3=+`nondet` picks, 4–5=+evaluator internals |
| `--hide` | `[]` | Variable names to hide from terminal output |
| `--out-itf` | — | Write traces in Informal Trace Format (for ITF Viewer) |
| `--mbt` | false | Emit `mbt::actionTaken` and `mbt::nondetPicks` metadata for MBT |

### Reading output

| Output | Meaning |
|---|---|
| `[observed]` | The simulator reached the requested observation and stopped |
| `"No violation found"` | Invariant held across all sampled traces |
| `<name> was observed in N trace(s)` | N sampled traces reached the target. Zero hits leave reachability open. |

### Verbosity guide

| Level | Shows | When to use |
|---|---|---|
| 0 | Nothing (silent) | Scripted/bulk runs where you only check the exit code |
| 1 | Pass/fail line only | Bulk runs |
| 2 (default) | Example trace (states) | Quick trace understanding |
| 3 | + `nondet` picks / state changes | Debugging failures |
| 4–5 | + evaluator internals | Deep debugging of the tool itself |

### Notifying the user about non-default actions

After calling `quint run` or `quint verify`, if a
non-default `init` or `step` was passed, always include a brief confirmation in your
reply, for example:

> Ran with `--init customInit --step myStep`.

If both are omitted (using Quint defaults), no confirmation line is needed.

### Reproducing a run

```bash
# Capture the seed from a violation, then replay
quint run spec.qnt --invariant myInv --seed 12345 --verbosity 3
```

---

## `quint test` — Deterministic Tests

Runs definitions whose names end in `Test`, or the names selected by `--match`.

```bash
quint test spec.qnt --main MyModule --match testName
```

### Key flags

| Flag | Default | Effect |
|---|---|---|
| `--main` | filename | Module to use |
| `--match` | names ending in `Test` | String or regex to filter test names |
| `--max-samples` | 1 with `--seed`, 10000 otherwise | Max runs for randomized tests |
| `--seed` | random | Seed for reproducibility |
| `--verbosity` | 2 | Output detail level |

### Reading output

```
[PASS] basicTest
[FAIL] transferTest
```

A `[FAIL]` shows which `.expect()` failed and the state at failure.

---

## `quint verify` — Apalache (Exhaustive)

Apalache checks all states reachable within `--max-steps` in bounded mode.
Apalache 0.62.x requires Java 21 or later. For a finite instance without a
step limit, see the [TLC instructions](../verification/methods.md#offline-checks).

```bash
quint verify spec.qnt \
  --main MyModule \
  --invariant myInvariant \
  --max-steps 10
```

Quint automatically downloads and starts Apalache. To use a running Apalache server:

```bash
apalache-mc server   # start Apalache server
quint verify spec.qnt --server-endpoint localhost:8822 --invariant myInv
```

### Key flags

| Flag | Default | Effect |
|---|---|---|
| `--main` | filename | Module to use |
| `--invariant` | — | Invariants to check (comma-separated) |
| `--init` | `init` | Name of the init action in the module |
| `--step` | `step` | Name of the step action in the module |
| `--inductive-invariant` | — | Inductive invariant (checked in 2–3 Apalache calls) |
| `--temporal` | — | Temporal properties to check |
| `--max-steps` | 10 | Bound on trace length |
| `--random-transitions` | false | Symbolic simulation instead of full exploration |
| `--out-itf` | — | Write counterexample trace to ITF file |

### When to use verify vs run

| Tool | Coverage | Cost | Use when |
|---|---|---|---|
| `quint run` | Sampled | Seconds | Early design, quick sanity check |
| `quint verify --backend apalache` | All states up to the step bound in bounded mode | Minutes to hours | Check every execution within the bound |

---

## REPL

```bash
quint                           # start blank REPL
quint -r spec.qnt::ModuleName  # load file and import module
```

To drive the REPL **non-interactively** (piping commands from a script/agent), add
`--backend=typescript` — the default Rust backend evaluates nothing on piped stdin
(`ERR_USE_AFTER_CLOSE: readline was closed`). Interactive TTY use works on either backend.

```bash
printf 'init\nstep\nbalances\n' | quint -r spec.qnt::ModuleName --backend=typescript
```

### REPL commands

| Command | Effect |
|---|---|
| `.load spec.qnt` | Load (or reload) a file |
| `.clear` | Reset all session state |
| `.save kettle.qnt` | Save session to file |
| `.seed[=<n>]` | Set (or get) the random seed — makes `nondet`/`oneOf` picks reproducible: same seed, same trace |
| `.exit` | Exit REPL |
| `:type expr` | Show inferred type of expression |

### REPL workflow

```
>>> init              // apply init action (returns true if succeeded)
>>> step              // take one random step
>>> myInvariant       // evaluate an invariant in the current state
>>> myPureFunc(arg)   // call any pure def
>>> :type balances    // inspect type
```

Force a specific state with an anonymous action:

```quint
>>> all { balances' = Set("alice").mapBy(_ => 999), phase' = "ready" }
true
>>> balances
Map("alice" -> 999)
```

---

## Common Patterns

### Check a witness (reachability)

```bash
# Count traces for every observation in the main module.
quint run spec.qnt --max-steps 100

# Stop at the first hit for canDecide.
quint run spec.qnt --observation canDecide --max-steps 100
```

### Check a safety invariant

```bash
# Invariant should be SATISFIED — violation means a bug.
# Use at least 10000 samples for a safety check. Set --max-samples explicitly with --seed.
quint run spec.qnt --invariant noNegativeBalances --max-steps 100
```

### Run a specific test

```bash
quint test specTest.qnt --main specTest --match happyPath
```

### Generate an ITF trace for the viewer

```bash
quint run spec.qnt --observation canDecide --out-itf trace_{seq}.itf.json
```
