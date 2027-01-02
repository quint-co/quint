# Quint CLI: Tool for the Quint specification language

**WARNING**: *This is a preliminary manual in the style of [Working
Backwards]. Some commands are not implemented yet.*

`quint` is a command line interface tool for working with the [Quint
specification language](./lang.md). It is the primary access point for testing
and integration with other tools.

The main commands of `quint` are as follows:

 - [x] `repl` starts the REPL (Read-Eval-Print loop) for Quint
 - [x] `compile` parses, typechecks, and processes a quint specification
       into the `--target` format, writing the results to stdout
 - [x] `parse` parses a Quint specification and resolves names
 - [x] `typecheck` infers types in a Quint specification
 - [x] `run` executes a Quint specification via random simulation
        similar to stateful property-based testing
 - [x] `test` runs unit tests against a Quint specification
 - [x] `verify` verifies a Quint specification with symbolic model checking
        (via Apalache) or explicit-state model checking (via TLC)
 - [x] `docs` produces documentation
 - [ ] `lint` checks a Quint specification for known deficiencies
 - [ ] `indent` indents a Quint specification

In the following, we give details about the above commands.

## Installation

``` sh
npm i @informalsystems/quint -g
```

## Command `repl`

This is the default operation if no other subcommand is given:

```sh
$ quint
```

You can also invoke it directly with `quint repl`:

```sh
$ quint repl --help
quint repl

run an interactive Read-Evaluate-Print-Loop

Options:
      --help     Show help                                             [boolean]
      --version  Show version number                                   [boolean]
  -r, --require  filename[::module]. Preload the file and, optionally, import
                 the module                                             [string]
      --verbosity  control how much output is produced (0 to 5)
                                                           [number] [default: 2]
      --seed       random seed to use for non-deterministic choice      [string]
      --backend    the backend to use for evaluation
                [string] [choices: "typescript", "rust"] [default: "typescript"]
```

```sh
quint repl
```

The REPL is especially useful for learning the language. See the
[repl](./repl.md) documentation for more details.

The verbosity levels 3 and 4 are used to show execution details. They are
especially useful for debugging complex specifications.

## Command `compile`

```sh
$  quint compile --help
quint compile <input>

compile a Quint specification into the target, the output is written to stdout

Options:
  --help              Show help                                        [boolean]
  --version           Show version number                              [boolean]
  --out               output file (suppresses all console output)       [string]
  --main              name of the main module (by default, computed from
                      filename)                                         [string]
  --init              name of the initializer action  [string] [default: "init"]
  --step              name of the step action         [string] [default: "step"]
  --invariant         the invariants to check, separated by commas      [string]
  --temporal          the temporal properties to check, separated by commas
                                                                        [string]
  --target            the compilation target.
                         [string] [choices: "tlaplus", "json"] [default: "json"]
  --flatten           Whether or not to flatten the modules into one. Use
                      --flatten=false to disable       [boolean] [default: true]
  --verbosity         control how much output is produced (0 to 5)
                                                           [number] [default: 2]
  --apalache-version  The version of Apalache to use, if no running server is
                      found (using this option may result in incompatibility)
                                                    [string] [default: "0.47.2"]
  --server-endpoint   Apalache server endpoint hostname:port
                                            [string] [default: "localhost:8822"]
```

Given a quint specification as input, this command parses, resolves imports,
typechecks, and then "flattens" the specification into on module containing just
the needed definitions (unless `--flatten=false` is given).

The main module is determined as follows: If a module name is specified by
`--main`, that takes precedence. Otherwise, if there is only one module in the
input file, that is the main module. Otherwise, the module with the same name as
the file is taken to be the main module.

The main module must specify a state machine. This means it must either define
actions named `init` and `step`, specifying the initial state and the
transition action respectively, or suitable actions defined in the main module
must be indicated using the `--init` and `--step` options.

The following compilation targets are supported

- `json`: The default target, this produces a json representation, in the same
  format which is described under [`parse`](#command-parse) and
  [`typecheck`](#command-typecheck), below.
- `tlaplus`: Quint uses its integration with Apalache to compile the
  specification into TLA+.

## Command `parse`

*Warning: The language is still in active development, and breaking changes are
to be expected.*

```sh
$ quint parse --help
quint parse <input>

parse a Quint specification

Options:
  --help         Show help                                             [boolean]
  --version      Show version number                                   [boolean]
  --out          output file                                            [string]
  --source-map   name of the source map                                 [string]
```

This command reads a Quint specification from the file `<spec>.qnt`, parses the
specification and resolves the imports relative to the directory of
`<spec>.qnt`. If the command produces errors, these errors are printed on
`stderr`. If there are no errors, nothing is printed.

If the user supplies the flag `--out`, then the
parsing result is written to the file `<out>.json`. Depending on the outcome,
the following is written:

 - If the command succeeds, the file contains the parsed and resolved module
   in [Quint IR][] (JSON):

   ```json
   {
     "stage": "parsing",
     "module": <IR>,
     "warnings": [ <warnings> ]
   }
   ```

   The module contents is the JSON representation of [Quint IR][]. The warnings
   are written in the format of [ADR002][].

 - If the command fails, the file contains an error message in JSON:

   ```json
   {
     "stage": "parsing",
     "errors": [ <errors> ]
   }
   ```

   The errors and warnings are written in the format of [ADR002][].

## Command typecheck

```sh
quint typecheck [--out=<out>.json] <spec>.qnt
```

This command infers types in the Quint specification, which is provided in the
input file `<spec>.qnt`. Before doing that, it performs the same steps as the
command `parse`. If the command produces errors, these errors are printed on
`stderr`. If there are no errors, nothing is printed.

**Option `--out`**. If the user supplies the flag `--out`, then the
parsing result is written to the file `<out>.json`. Depending on the outcome,
the following is written:

 - If the command succeeds, the file contains the parsed and resolved module
   in [Quint IR][] (JSON):

   ```json
   {
     "stage": "typechecking",
     "module": <IR>,
     "types": { <typemap> }
     "effects": { <effectmap> }
   }
   ```

   The module contents is the JSON representation of [Quint IR][], the `types`
   and `effects` map source IDs of entities in the `module` to their inferred
   type or effect.

 - If the command fails, the file contains an error message in JSON:

   ```json
   {
     "stage": "typechecking",
     "errors": [ <errors> ]
   }
   ```

   The errors and warnings are written in the format of [ADR002][].

## Command run

```sh
$ quint run --help
quint run <input>

Simulate a Quint specification and (optionally) check invariants

Options:
  --help         Show help                                             [boolean]
  --version      Show version number                                   [boolean]
  --out          output file (suppresses all console output)            [string]
  --main         name of the main module (by default, computed from filename)
                                                                        [string]
  --out-itf      output the trace in the Informal Trace Format to file, e.g.,
                 out_{seq}.itf.json where {seq} is the trace sequence number
                                                                        [string]
  --max-samples  the maximum number of runs to attempt before giving up
                                                       [number] [default: 10000]
  --n-traces     how many traces to generate (only affects output to out-itf)
                                                           [number] [default: 1]
  --max-steps    the maximum on the number of steps in every trace
                                                          [number] [default: 20]
  --init         name of the initializer action       [string] [default: "init"]
  --step         name of the step action              [string] [default: "step"]
  --invariants   space separated list of invariants to check (definition
                 names), instead of the invariant definitions of the main
                 module. All invariants are combined with AND and checked
                 together, with detailed reporting of which ones were violated
                                                           [array] [default: []]
  --invariant    invariant to check, instead of the invariant definitions of
                 the main module: a definition name or an expression. Can be
                 used together with --invariants                        [string]
  --no-invariant check no invariants, including the invariant definitions of
                 the main module                      [boolean] [default: false]
  --observation  observation to look for: a definition name or an expression.
                 The command stops at the first trace that reaches one, and
                 fails if none is reached. Can be given several times
                                                           [array] [default: []]
  --witnesses    space separated list of expressions to report on (counting
                 for how many traces each one is true)
     [deprecated: declare observation definitions, or use --observation] [array]
                                                                   [default: []]
  --hide         space separated list of variable names to hide from the terminal
                 output (does not affect ITF output)       [array] [default: []]
  --seed         random seed to use for non-deterministic choice        [string]
  --verbosity    control how much output is produced (0 to 5)
                                                           [number] [default: 2]
  --mbt          (experimental) whether to produce metadata to be used by
                 model-based testing                  [boolean] [default: false]
  --backend      the backend to use for simulation
                [string] [choices: "typescript", "rust"] [default: "typescript"]
```

 - If there are no critical errors (e.g., in parsing, typechecking, etc.), the
 simulator tries to find the shortest trace that violates the invariant.  If it
 finds one, it prints the trace on the standard output.  If it does not find a
 violating trace, it prints the longest sample trace that the simulator has
 found during the execution. When the parameter `--out` is supplied, the trace
 is written as a JSON representation of Quint IR in the output file. When the
 parameter `--out-itf` is supplied, the traces are written in the [Informal Trace
 Format][]. This output can be conveniently displayed with the [ITF Trace
 Viewer][], or just with [jq][].

 - If the specification cannot be run (e.g., due to a parsing error), the file
   contains an error message in JSON:

   ```json
   {
     "stage": "running",
     "errors": [ <errors> ]
   }
   ```

   The errors and warnings are written in the format of [ADR002][].

### Invariants and observations

When no flag selects invariants, every `invariant` definition of the main
module is checked. The rules for the flags are listed below.

 - `--invariant` and `--invariants` replace the `invariant` definitions, and
   `--invariant true` checks no invariant.
 - `--no-invariant` checks no invariant.
 - Every `observation` definition is counted, and the counts are printed at
   verbosity 2 and above. When an `observation` definition is never reached, a
   warning is printed, and the exit code stays 0.
 - The run stops at the first trace that reaches an `--observation`, and that
   trace is reported with the status `observed`. When no `--observation` is
   reached, the run fails with exit code 1. The `observation` definitions are
   still counted in both cases, but they give no warning. A run that reaches no
   `--observation` writes no trace with `--out-itf`, and it prints none either.
 - A violated invariant takes precedence over a reached `--observation`, even
   when both happen in the same state.
 - An observation that fails to evaluate ends the run with a runtime error, as
   an invariant does.
 - `--witnesses` is deprecated. Its expressions are counted like `observation`
   definitions.

`--no-invariant` is rejected together with `--invariant` or `--invariants`.

For example, a spec is assumed that declares the invariant `noOverdraft` and
the observations `aliceRich` and `bobBroke`. The table shows the outcome of
four commands when `bobBroke` is never reached.

| Command                                         | Invariants that are checked | Result                                    | Exit code |
| ----------------------------------------------- | --------------------------- | ----------------------------------------- | --------- |
| `quint run spec.qnt`                            | `noOverdraft`               | A warning that `bobBroke` is not reached  | 0         |
| `quint run spec.qnt --invariant 'total == 200'` | `total == 200`              | A warning that `bobBroke` is not reached  | 0         |
| `quint run spec.qnt --observation aliceRich`    | `noOverdraft`               | A trace that ends where `aliceRich` holds | 0         |
| `quint run spec.qnt --observation bobBroke`     | `noOverdraft`               | `[not observed]`                          | 1         |

The definitions that the main module imports unqualified, as in `import P.*`,
are collected too. The definitions of a qualified import, such as `import P as
p`, are not collected.

### The `--mbt` flag
When this flag is given, the Quint simulator will keep track of two additional
variables on the traces it produces:
- `mbt::actionTaken`: The first action executed by the simulator on each step, reset
  at every `any` evaluation. That is, if the spec has nested `any` statements,
  `mbt::actionTaken` will correspond to the action picked in the innermost `any`.
- `mbt::nondetPicks`: A record with all `nondet` values that were picked since the
  last `any` was called (or since the start, if there were no `any` calls in the
  step).

`quint verify --backend veil --mbt` writes the same two variables in each state
of a counterexample to an invariant, and of an execution that reaches an
`--observation`, with the values that the simulator would record for the steps
of that execution. A lasso, the counterexample to a `--temporal` property that
ends in a loop, gets neither. With another backend, `quint verify` refuses
`--mbt`. The Veil backend also refuses it for a spec whose initializer or step
reaches a `nondet` of a polymorphic type, such as `nondet w = Set(v).oneOf()`
in an action `touch(v)`: it reads each pick at the type that Quint infers for
its `nondet`.

Keep in mind that this is an experimental flag and it is specially subject to
changes in its behavior.

## Command test

```sh
$ quint test --help
quint test <input>

Run tests against a Quint specification

Options:
  --help       Show help                                               [boolean]
  --version    Show version number                                     [boolean]
  --main       name of the main module (by default, computed from filename)
                                                                        [string]
  --out        output file (suppresses all console output)              [string]
  --max-samples  the maximum number of successful runs to try for every
                 randomized test                       [number] [default: 10000]
  --seed       random seed to use for non-deterministic choice          [string]
  --verbosity  control how much output is produced (0 to 5)[number] [default: 2]
  --match      a string or regex that selects names to use as tests
               (default: names ending with "Test")                    [string]
  --backend    backend to run tests [choices: "typescript", "rust"] [default: "typescript"]
```

 - By default, `quint test` runs definitions whose names end with `Test`.
   Pass `--match` (a string or regular expression) to select other names.
   If no definition matches, the command prints an error and exits with a
   non-zero status.

 - If there are no critical errors (e.g., in parsing, typechecking, etc.), the
   command succeeds. The output file contains the parsed and resolved module in
   [Quint IR][] (JSON):

   ```json
   {
     "stage": "testing",
     "passed": [ <names of the successful tests> ],
     "failed": [ <names of the failed tests> ],
     "ignored": [ <names of the ignored tests> ],
     "errors": [ <errors and warnings> ]
   }
   ```

 - If the tests cannot be run (e.g., due to a parsing error), the file contains
   an error message in JSON:

   ```json
   {
     "stage": "testing",
     "errors": [ <errors and warnings> ]
   }
   ```

   The errors and warnings are written in the format of [ADR002][].

## Command verify

```sh
$  quint verify --help
quint verify <input>

Verify a Quint specification via a model checker (Apalache or TLC)

Options:
  --help                 Show help                                      [boolean]
  --version              Show version number                            [boolean]
  --out                  output file (suppresses all console output)     [string]
  --main                 name of the main module (by default, computed from
                         filename)                                       [string]
  --init                 name of the initializer action[string] [default: "init"]
  --step                 name of the step action       [string] [default: "step"]
  --backend              the backend to use for verification: apalache, tlc or
                         veil, or manyan, warpspec, everystate and tlx, which
                         run through Manyan; NAME@VERSION picks a version of
                         the latter [string] [default: "apalache"]
  --invariant            the invariants to check, separated by commas, instead
                         of the invariant definitions of the main module [string]
  --inductive-invariant  inductive invariant to check (Apalache only). Can be
                         used together with ordinary invariants.         [string]
  --temporal             the temporal properties to check, separated by commas
                                                                         [string]
  --invariants           space separated list of invariants to check (definition
                         names), instead of the invariant definitions of the
                         main module. All invariants are combined with AND and
                         checked together, with detailed reporting of which ones
                         were violated                     [array] [default: []]
  --no-invariant         check no invariants, including the invariant
                         definitions of the main module
                                                      [boolean] [default: false]
  --observation          observation to look for: a definition name or an
                         expression. The command stops at the first trace that
                         reaches one, and fails if none is reached. Can be given
                         several times                     [array] [default: []]
  --search-observations  once the invariants hold, search for each observation
                         definition of the main module, with up to one more
                         model checker run per observation
                                                      [boolean] [default: false]
  --out-itf              output the trace in the Informal Trace Format to file
                         (Apalache only, suppresses all console output)  [string]
  --max-steps            the maximum number of steps in every trace (Apalache
                         only)                            [number] [default: 10]
  --random-transitions   choose transitions at random, i.e., use symbolic
                         simulation (Apalache only)   [boolean] [default: false]
  --apalache-config      path to an additional Apalache configuration file (in
                         JSON)                                           [string]
  --tlc-config           path to a TLC configuration file (in JSON)      [string]
  --verbosity            control how much output is produced (0 to 5)
                                                            [number] [default: 2]
```

<!-- TODO: Update after https://github.com/informalsystems/quint/issues/701 -->
Both backends require a [compatible installation of OpenJDK](https://quint-lang.org/docs/getting-started).

### Using Apalache (default)

By default, this command will automatically obtain and run [Apalache][].
You may also manually obtain and run a distribution of Apalache, following these
steps:

1. Install a distribution of [Apalache](https://apalache-mc.org/docs/apalache/installation/jvm.html).
2. Start the Apalache server `apalache-mc server` and ensure that it is running.

Apalache uses bounded model checking. This technique checks *all runs* up to
`--max-steps` steps via [z3][]. Apalache is highly configurable. See [Apalache
configuration](https://apalache-mc.org/docs/apalache/config.html#apalache-configuration)
for guidance.

When using Apalache and the parameter `--out-itf` is supplied, the trace is
written in the [Informal Trace Format][]. This output can be conveniently
displayed with the [ITF Trace Viewer][], or just with [jq][].

When `--inductive-invariant` is supplied, Quint will call Apalache multiple times:
  - 2 times if there is no ordinary invariant (`--invariant`)
    - First, checking that the inductive invariant holds in all initial states
      - `init=init`, `invariant=inductive-invariant`, `max-steps=0`
    - Then, checking that, starting from a state where inductive invariant
      holds, if we take a step, the inductive invariant will continue to hold.
      - `init=inductive-invariant`, `invariant=inductive-invariant`, `step=step`, `max-steps=1`
  - 3 times if there is an ordinary invariant. The third call checks whether the
    inductive invariant implies the ordinary invariant:
      - `init=inductive-invariant`, `invariant=ordinary-invariant`, `max-steps=0`

### Using TLC

[TLC][] is an explicit-state model checker that can be used as an alternative to Apalache:

```sh
quint verify --backend tlc myspec.qnt
```

TLC performs exhaustive state enumeration and works well for finite-state specifications.
Note that TLC cannot handle specifications with infinite domains.

TLC runtime can be configured via `--tlc-config` with a JSON file:

```json
{
  "maxHeap": "-Xmx8G",
  "stackSize": "-Xss515m",
  "workers": "auto"
}
```

### Using Manyan

[Manyan][] is a fast, TLC-compatible explicit-state model checker written in C that can be used as an alternative to TLC:

```sh
quint verify --backend manyan myspec.qnt
```

Quint downloads Manyan automatically on first use. Like TLC, Manyan compiles the Quint specification to TLA+ via Apalache and performs exhaustive state enumeration for finite-state specifications, supporting invariants, temporal properties, and observations. The worker count can be configured via `--tlc-config` (`"workers"`).

`--backend manyan@VERSION` runs the Manyan release VERSION, instead of the one that Quint pins, 0.40.3.

Manyan can also run other checkers. `--backend NAME[@VERSION]` runs `manyan -backend NAME[@VERSION]` for each name of this table. Manyan downloads the checker on first use, and takes its latest version when none is given.

| NAME | Checker |
| --- | --- |
| `warpspec` | WarpSpec |
| `everystate` | EveryState |
| `tlx` | TLX |

```sh
quint verify --backend tlx myspec.qnt
quint verify --backend warpspec@0.4.0 myspec.qnt
```

Any other name is refused, and the error lists the names that are accepted. `apalache`, `tlc` and `veil` take no version: `--backend tlc@1.8` is refused. The version of Apalache, whose JAR TLC uses, is set with `--apalache-version`.

The [Manyan documentation](https://github.com/soasme/manyan/blob/main/docs/backends.md) lists the checkers and the options they take. Quint gives the checker the invariants and temporal properties, and the initial and step actions, in a `.cfg` file. These checkers take no TLC option, so Quint gives them no `-deadlock` or `-workers`. Quint puts `CHECK_DEADLOCK FALSE` in the `.cfg` instead, so they do not check for a deadlock, as `--backend tlc` does not. A `"workers"` in `--tlc-config` is refused.

Manyan has no counterpart yet of `--inductive-invariant`, `--random-transitions`, `--apalache-config`, `--out-itf` and `--max-steps`. `quint verify` refuses each of them for `manyan` and for these checkers, naming it, and runs nothing.

### Output

If there are no critical errors (e.g., in parsing, typechecking, etc.), this
command sends the Quint specification to the selected model checker, which
will try to find an invariant violation. If it finds one, it prints the trace
on the standard output.

If the specification cannot be run (e.g., due to a parsing error), the file
contains an error message in JSON:

   ```json
   {
     "stage": "verifying",
     "errors": [ <errors> ]
   }
   ```

   The errors and warnings are written in the format of [ADR002][].

With `--backend veil`, a search of the invariants that finds no violation
writes three numbers about the state graph to the file of `--out`, also when an
`--observation` is not reached:

 - `exploredStates`: the states that the model checker explored.
 - `exploredTransitions`: the transitions that it explored. TLC's "states
   generated" adds the initial states to this number. TLC also counts a
   transition more than once when its guard holds in more than one way: once
   for each disjunct of an `or` that holds, and once for each value that
   satisfies an `exists`. Veil counts it once.
 - `diameter`: the number of steps of the longest of the shortest executions
   that reach each state. TLC, run with one worker, prints this number plus one
   as the depth of the state graph, since it counts the states of an execution,
   not its steps. The TLC Toolbox shows that depth as the diameter. With several
   workers, TLC's depth is only an estimate.

A check of `--temporal` properties writes none of these numbers about its own
search. When the invariants hold and a temporal property then fails, `--out`
writes the numbers of the search of the invariants beside the violation.

### Invariants and observations

The invariants are selected as in [`quint run`](#invariants-and-observations).
The `observation` definitions are searched for only with
`--search-observations`, since every search takes more model checker runs.
Without the flag, a hint names the declared observations once the invariants
hold.

With `--search-observations`, each `observation` definition is searched for once
the invariants hold. An observation `O` is searched for by checking the
invariant `not(O)`, and a counterexample marks every observation that it
reaches. With `n` observations, at most `n` more runs are needed. An
observation that is never reached gives a warning, and the exit code stays 0.
With Apalache, an observation is reported as not reached when no trace of up to
`--max-steps` steps reaches it.

An `--observation` is checked in the first run as the invariant `not(O)`. The
run stops at the first trace that reaches it, and the run fails with exit code
1 when no trace reaches it. `--search-observations` is rejected together with
`--observation`, and both flags are rejected together with
`--inductive-invariant`.

## Command lint

*This command is not implemented yet.*

```sh
quint lint [--config=config.json] [--out=<out>.json] <spec>.qnt
```

This command checks an input specification `<spec>.qnt` against a set of rules.
If no errors or warnings are found, this command outputs nothing.
When errors or warning are found, this command outputs them to `stderr`,
unless the command `--out` is specified.

**Option `--config`**. This parameter specifies a configuration file in the
JSON format. This configuration files specifies linting rules. The exact format
is to be specified in the future.

**Option `--out`**. If the user supplies the flag `--out`, then the
result is written to the file `<out>.json`. Depending on the outcome,
the following is written:

 - If the command succeeds, the file contains the success data structure:

   ```json
   {
     "status": "linted"
   }
   ```

 - If the command fails, the file contains error messages and warnings in JSON:

   ```json
   {
     "result": "error",
     "messages": [ <errors and warnings> ]
   }
   ```

   The errors and warnings are written in the format of [ADR002][].

## Command indent

*This command is not implemented yet.*

```sh
quint indent [--config=config.json] [--out=<out>.qnt] <spec>.qnt
```

This rule formats the input specification according to the default indentation
rules. Unless the option `--out` is specified, the formatted specification
is written on the standard output.

**Option `--out`**. The optional parameter `--out` specifies the name of
an output file in the Quint format.

**Option `--config`**. This parameter specifies a configuration file in the
JSON format. This configuration files specifies the indentation rules. The
exact format is to be specified in the future.

[ADR002]: ./development-docs/architecture-decision-records/adr002-errors.md
[Working Backwards]: https://www.allthingsdistributed.com/2006/11/working_backwards.html
[Source map]: https://docs.google.com/document/d/1U1RGAehQwRypUTovF1KRlpiOFze0b-_2gc6fAH0KY0k/edit
[Quint IR]: https://github.com/informalsystems/quint/blob/main/quint/src/ir/quintIr.ts
[REPL]: https://en.wikipedia.org/wiki/Read%E2%80%93eval%E2%80%93print_loop
[Informal Trace Format]: https://apalache-mc.org/docs/adr/015adr-trace.html
[ITF Trace Viewer]: https://marketplace.visualstudio.com/items?itemName=informal.itf-trace-viewer
[jq]: https://stedolan.github.io/jq/
[z3]: https://github.com/z3prover/z3
[Apalache]: https://apalache-mc.org/
[TLC]: https://lamport.azurewebsites.net/tla/tools.html
[Manyan]: https://github.com/soasme/manyan
