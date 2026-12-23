# Where to put files

Every flow writes into `.quint/` at the root of the target project.
The only exception is the model-based test code, which goes where the project's test runner finds it.

```
.quint/
├── specs/<system>/            kept: <system>.qnt, <system>_test.qnt, verification report, Lean obligations
├── investigations/<run>/      scratch: bug finding
├── verification/<run>/        scratch: spec copies, strengthened copies, logs
└── mbt/<run>/                 scratch: ITF traces, replay output, failing traces

<project test dir>/            kept: quint-<suite> driver tests and the quint-connect module
```

## Name the folders

Name `<system>` after the component the spec describes, for example `lock-service`.
Name `<run>` with the date and a short topic, for example `2026-12-23-retries`.
Create a new run folder for each new run.
Reuse the run folder when you resume a run.

## Keep specs and scratch apart

Kept files are the ones the team reviews and commits.
Scratch files reproduce a result but are not reviewed.
Before you write into `.quint/` for the first time, ask the user whether to add these lines to the project's `.gitignore`:

```
/.quint/*
!/.quint/specs/
```

To keep a model from a run folder, copy it into `.quint/specs/<system>/`.
Leave the original in the run folder, so the run's evidence stays intact.

## Name the driver tests

Name each test file `quint-<suite>`, for example `tests/quint-retries.rs`.
If the language needs a suffix or forbids hyphens, keep the `quint` prefix and follow the language, for example `quint_retries_test.go`.
Point each driver at its spec in `.quint/specs/<system>/`, with the path relative to where the test runner starts.

If no [connector](model-based-testing/drivers.md#available-connectors) fits the language, write your own and name it `quint-connect`.
Put it beside the driver tests as a shared module, for example `tests/quint_connect.py` or `tests/quint-connect/index.ts`.

## Follow the user's layout

The user decides where each file goes and whether the team keeps it.
An instruction from the user, or a rule in the project's `AGENTS.md` or `CLAUDE.md`, overrides this guide.
The override can move a file, rename a folder, or turn a scratch file into a kept file, and the reverse.
Apply it to every later file of the same kind in the run.
