# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## UNRELEASED

### Added

- `quint verify --backend <URL or folder>` runs any model checker that implements the TLA+ checker standard, with no code for that checker in Quint. The backend is the URL of the checker's repository, the URL of its manifest `tla-checker.toml`, or the folder it is installed in. Quint installs a missing checker under `$QUINT_HOME/checkers` after it asks for confirmation and verifies the SHA-256 checksum of the archive. `--backend-version <tag>` takes the checker from a tag of its repository, and `--install-backend` installs it without asking, which is needed when there is no terminal. Quint translates the spec to TLA+ itself for these checkers, without Apalache or a JVM. Quint warns when a check needs a capability that the checker's manifest lists as experimental, and when a checker found no violation in a search that was not exhaustive. A checker that ran out of time or memory fails the command with its reason. `--backend-option <name>=<value>` sets an option that the checker's manifest declares. A counterexample is printed as with Apalache, and written to `--out-itf`
- `quint verify --backend veil` reads the environment variable `QUINT_VEIL_CHECKERS`, the number of compiled model checkers that a check keeps in the Veil workspace when it compiles one, 4 when it is unset or empty. The workspace is shared, so a check with a smaller number deletes checkers that another check kept. A value that is not a positive integer fails the check before Veil is set up
- `quint verify --backend veil` writes `exploredTransitions` and `diameter` beside `exploredStates` in the JSON of `--out`, when its search of the invariants finds no violation, and prints them in the line `[Veil] Explored ...`. The diameter is the number of steps of the longest of the shortest executions that reach each state, one less than the depth that TLC reports when it runs with one worker
- `quint verify --backend veil --mbt` writes `mbt::actionTaken` and `mbt::nondetPicks` in each state of a counterexample to an invariant, and of an execution that reaches an `--observation`, as `quint run --mbt` writes them. A lasso, the counterexample to a `--temporal` property that ends in a loop, gets neither. Other backends refuse `--mbt`, and so does the Veil backend for a `nondet` of a polymorphic type

### Changed

- `quint compile --out <file>` writes to `<file>` the JSON that `quint compile` prints without `--out`, which has only the main module, and prints nothing. Before, it printed that JSON, and wrote to `<file>` every module before flattening, as `quint typecheck --out` does

### Deprecated
### Removed
### Fixed

- `quint compile` and `quint verify` no longer crash with `RangeError: Invalid string length` on a large spec. They write JSON in pieces, and send Apalache only the parts of the spec that it reads. A spec that is still too large to be sent to Apalache is reported as an error (#2046)
- `quint compile --target tlaplus --out <file>` writes the TLA+ to `<file>`, instead of printing it and writing the JSON of the spec to `<file>`, and leaves `<file>` unchanged when the translation fails (#2112)
- `quint verify --backend tlc` reports why Apalache failed to translate the spec to TLA+, instead of `error`
- Quint no longer prints `[DEBUG]` lines on stdout for some syntax errors
- `quint verify --backend tlc` and `quint compile --target tlaplus` report an error when two names become the same TLA+ identifier, such as `a::x` and `a_x`, instead of checking or printing a different model (#2072)
- Fixed `quint verify --backend veil` reporting `the Veil model checker reported no result` for a long counterexample. Quint keeps only the end of the checker's output, and cut it inside a counterexample longer than what it keeps, 8 Mi characters
- `quint verify --backend veil` fails with `found an execution that reaches <observations>, which could not be read: <reason>` when it cannot read the execution that reaches an `--observation`, as it fails for a counterexample to an invariant. Before, it reported the observation as reached, printed no trace and wrote no `--out-itf` file
- `quint compile` no longer truncates its output to 64KiB when stdout is a pipe
- `quint verify --backend apalache` reports `failed to read Apalache config: ...` when the file given with `--apalache-config` cannot be read or parsed, instead of crashing with `TypeError: Do not know how to serialize a BigInt` (#2100)
- Type checking no longer copies a type once for every level of its nesting, which made specs with deeply nested record and sum types several times slower to check
- Giving `--seed` more than once, e.g. `--seed=1 --seed=2`, is now reported as `--seed can not be specified more than once`, like for other options. Before, the error was `--seed must be a big integer, found: 1,2`
- `quint verify --backend veil` no longer fails with a Lean type mismatch when a spec uses `st` or `th` as an identifier, and keeps escaped identifiers distinct from existing names ending in `_`
- `quint verify --backend veil` no longer fails with a Lean type mismatch when a spec names a definition, parameter or value `x_conc` next to a state variable `x`, and `--proofs` accepts a temporal property named `e` or `i`
- `quint verify` and `quint compile --target tlaplus` no longer fail with `No entry found for id ... in lookup table` on specs that use `allListsUpTo`, `getOnlyElement`, `foldr` or `q::debug`, which Apalache does not implement. These are replaced with Quint definitions before the spec is sent to Apalache, also where they are passed by name, as in `S.map(getOnlyElement)`. `getOnlyElement` on a set that is not a singleton can take any value in Apalache, so Apalache reports a counterexample for an invariant that depends on it, and Quint warns `Called 'getOnlyElement' on a set with <n> elements`. TLC reports it as a `CHOOSE` with no element that satisfies it. `q::debug` prints nothing (#1568, #1840)
- A variable or record field named `constructor` works with the Rust backend and `--backend veil`. A name that contains `__proto__` is still refused there, now with an error that names it, such as ``Quint does not support names that contain `__proto__`, rename `x__proto__` ``. Unreadable backend output is reported with its reason instead of `[object Object]`

### Security

## v0.35.0 -- 2026-11-27

### Added

- `quint verify --backend veil` checks a spec with Veil's compiled model checker, which `quint` downloads and builds on first use, and which checks invariants on every core, as TLC does. With it, `--state-constraints` names the definitions that a state must satisfy to be explored
- With `--backend veil`, `--inductive-invariant` is proved by Veil's SMT backend for every value of the constants. When static analysis allows it, `quint` adds the invariants `m.keys() == S` that rule out counterexamples at a key that a map lacks
- `quint verify --backend veil --proofs <file>` checks a Lean file that proves each invariant of `--invariants` in every reachable state, and each temporal property of `--temporal` on every behavior, on Lean's standard axioms. `--trust-smt` also counts a proof that rests on answers of the SMT solver
- `quint verify --backend veil --synthesize-invariant <name>` searches with Veil's `#updr` for invariants that make `<name>` inductive, and reports what Veil certifies
- `quint verify --backend veil --symbolic` checks the invariants with Veil's SMT solver in every execution of up to `--max-steps` steps
- `quint veil status` tells whether Veil is ready, and `quint veil install` sets it up ahead of the first check
- The `quint-verification` agent skill, which plans and runs the verification of a spec
- `unwrap` and `filterMap` in `basicSpells`

### Changed

- When a command fails, the JSON that `--out` writes gives the reason in `message`

### Deprecated
### Removed
### Fixed
### Security

## v0.34.0 -- 2026-11-22

### Added

- `invariant` and `observation` definitions, which are `val`s that `quint run` and `quint verify` collect by name. Every `invariant` of the main module is checked, and every `observation` is reported as reached or not, including the ones that the main module imports unqualified (`import P.*`). `invariant` and `observation` can still be used as names
- `--observation O` for `quint run` and `quint verify` stops at the first trace that reaches `O` and reports it with the status `observed`. When no `--observation` is reached, the command fails with exit code 1
- `--no-invariant` turns the declared invariants off
- `quint verify --search-observations` searches for each `observation` definition once the invariants hold, with at most one more model checker run per observation
- The Rust backend now supports integers outside the 64-bit range, like the TypeScript backend, e.g. `2^256 - 1`. Before, integer literals outside the i64 range were rejected with `QNT600`, and overflow arithmetic failed with `QNT601` (#1995)

### Changed

- `--invariant` and `--invariants` replace the `invariant` definitions of the main module, which are checked when neither is given. `quint run` prints the invariants that it checked at verbosity 2 and above
- Observation counts are printed at verbosity 2 and above, under `Observations:`, as `<observation> was observed in <n> trace(s)`
- `quint run` and `quint verify` name the violated invariant even when they check only one
- The TypeScript simulator evaluates observations in the initial state too, as the Rust simulator does
- The Rust backend no longer enumerates intervals, `tuples`, `powerset` and `setOfMaps` into a set when it only needs to iterate over them (`fold`, `exists`, `forall`, `map`, `filter`, `mapBy`, `flatten`, `setToMap`, `getOnlyElement`, and the domain of `setOfMaps(...).oneOf()`). `exists` and `forall` stop at the first match without building the set, so e.g. `1.to(30).powerset().exists(s => ...)` no longer runs out of memory
- The Rust backend now iterates intervals in ascending order, e.g. `0.to(9).fold([], (acc, e) => acc.append(e))` returns `[0, 1, ..., 9]`. The order of `fold` over sets remains unspecified
- With the Rust backend, a `--seed` from a previous version can produce a different trace in this version for specs that pick from `setOfMaps` with `oneOf`.

### Deprecated

- `--witnesses` for `quint run`. An `observation` definition is counted without a flag, and a trace that reaches an observation is shown with `--observation`

### Removed
### Fixed

- A runtime error in an expression given on the command line, such as `--invariant`, is printed without the message "Something unexpected happened during error reconstruction"
- An expression given with `--invariant`, `--invariants`, `--observation` or `--witnesses` that does not resolve is reported with the flag that gives it. An error in one expression is no longer reported again for a later expression that resolves
- `quint typecheck` reports an arity error when a parameterized type is used with no arguments (for example `o: Option` instead of `o: Option[a]`), instead of crashing with an internal unification error (#2006)
- A doc comment placed at the end of a module, immediately before the closing `}`, is now accepted and ignored. Previously it failed to parse and hid other errors in the file (#2013)
- The REPL no longer fails with `readline was closed` on Node.js 24 when its input is piped, e.g. `echo "1 + 1" | quint`
- `quint test` exits with an error when no definitions match. Previously, a run that selected nothing (including `quint test FILE` with no names ending in `Test`, the default filter) printed only the module name and exited 0. With `--out`, that diagnostic is included in the JSON `errors` array (#2056)
- Fixed `flatten` in the Rust evaluator silently returning an empty set for infinite inner sets, e.g. `Set(Int).flatten()`. It now reports `QNT501`
- Fixed the Rust backend treating equal values as different: sets with different representations as set elements and map keys (e.g. `Set(1.to(3), Set(1, 2, 3)).size()` returned 2 and `Map(2.to(4) -> 1).get(Set(2, 3, 4))` failed), maps with keys added in a different order as set elements, and empty `tuples` and `setOfMaps` built from different sets (e.g. `tuples(Set(), Set(1)) == tuples(Set(2), Set())` returned `false`). Map keys are no longer normalized, which speeds up map operations (#1633)
- The TypeScript evaluator compares lazy sets as sets. Empty `tuples` products built from different operands are equal, and `setOfMaps` with an empty domain is `Set(Map())` for every range, so `tuples(Set(), Set(1)) == tuples(Set(2), Set())` and `setOfMaps(Set(), Set(1)) == setOfMaps(Set(), Set(2))`. The same holds for a powerset of an empty product (#2058)

### Security

## v0.33.1 -- 2026-10-28

### Added
### Changed

- Upgraded the default Apalache version to 0.62.4.

### Deprecated
### Removed
### Fixed

- Rust backend output parsing accepts variable names that contain `constructor`, such as `constructorPanicked`, and still rejects the exact `constructor` key (#2041)
- The REPL now resolves `import ... from` paths relative to the loaded file instead of the working directory, so `quint -r dir/spec.qnt` works when `spec.qnt` imports other files (#1449)
- The REPL now discards definitions from inputs rejected by static analysis. Before, they stayed in the lookup table and made the REPL crash with `invalid IR reference: type constructor ... has no type definition` after an unknown type alias was used, or repeat a type application error on every later input
- Fixed `quint run` recording a run twice when `step` cannot be extended. Such runs were written twice with `--n-traces` and `--out-itf`, the shortest traces were dropped when `--n-traces` equals `--max-samples`, and the trace length statistics counted them twice
- Fixed the Rust evaluator counting runs that cannot be extended or that violate an invariant twice in the trace length statistics
- Fixed the Rust evaluator failing to start on Linux systems with GLIBC older than 2.39, such as Ubuntu 20.04 and 22.04, with ``version `GLIBC_2.39' not found``. Quint now uses Rust evaluator v0.7.1, whose Linux binaries only require GLIBC 2.31 (#2051)
- Fixed launching the Apalache server on Windows, which failed with `EINVAL` on Node.js 18.20.2, 20.12.2, 21.7.2 and newer (#2009)
- Fixed launching the Apalache server on Windows when the Quint home directory (by default, the user's home directory) contains spaces
- Quint now stops the Apalache server it started when it receives SIGTERM or SIGHUP. Before, the server kept running and held its port
- Fixed `Cannot find module 'protobufjs/ext/descriptor'` when Quint is installed globally with pnpm (#2009)
- The Emacs plugins (`quint-mode.el` and `lsp-quint.el`) now declare `lexical-binding`, so Emacs 31 no longer warns about a missing `lexical-binding` cookie when loading them (#2042)

### Security

- Updated `adm-zip` 0.5→0.6 to fix vulnerabilities in zip parsing and extraction, used when installing the Rust evaluator on Windows (#2050)

## v0.33.0 -- 2026-09-28

### Added
### Changed

- `orKeep` and `mustChange` now accept expressions using `next`, so action properties like `always((next(x) > x).orKeep(x))` can be written and checked with `--backend tlc`
- Actions can be used as arguments of operators that are not specific to actions (e.g. `not`, `==`, `exists`, `forall`) in temporal definitions, making the result temporal, e.g. `always(not(A).orKeep(vars))`. Doing this in actions reports an error explaining it (and suggesting `nondet` instead of `exists`)
- `if`-`else` can be used with temporal formulas, e.g. `always((if (x < 3) next(x) == x + 1 else next(x) == 0).orKeep(x))`. As before, both branches of an `if` in an action must update the same variables
- Actions can take temporal arguments in temporal definitions, e.g. `Accept(owner.get(c), next(owner).get(c), c)`, so actions can be used as relations between the current and next state
- Upgraded the default Apalache version to 0.62.1, which requires Java 21 or newer.
- Shrink Rust evaluator's `Value` and `EvalResult` to cut allocations on the hot path.


### Deprecated
### Removed
### Fixed

- Fixed the Rust evaluator sometimes recording a wrong `mbt::actionTaken` and `mbt::nondetPicks` on the initial state of `--mbt` traces (#2012)
- Fixed concurrent `quint verify` runs failing with "Could not find or load main class tlc2.TLC" while another run was still downloading the Apalache distribution. The distribution is now unpacked in a temporary directory and moved into place once complete
- Fixed `and`, `or`, `implies` and `iff` being accepted to combine assignments in actions (e.g. `x > 0 and x' = 1`), a regression in v0.32.0. Use `all { ... }` and `any { ... }` in actions, as documented. In temporal definitions, they can combine actions and temporal formulas, e.g. `init and always(step.orKeep(vars))`
- Fixed flattening of qualified imports (`import A as C`) when an imported name starts with the qualifier, e.g. `Credits` with `C`, which failed with "Name 'C::Credits' not found"
- `mustChange` (`<<A>>_v` in TLA+) is now correctly printed in the TLA+ output, so it can be checked with `--backend tlc`. Quint now post-processes the TLA+ produced by Apalache to fix issues in its pretty printer
- Fixed `--step`/`--init` resolving to a state variable instead of an action when the variable is named `step` or `init` (#1969)
- `quint compile --target=json` no longer requires `init` and `step` to exist in the module (#1971)
- Prevent stack overflow in `getTraceStatistics` (#1992)
- Fixed `QNT502` ("Variable ... not set") when the right-hand side of an assignment to an instance variable reads a variable of the enclosing module. The right-hand side is now evaluated in the caller's context, in both the TypeScript and Rust evaluators (#2027)


### Security

## v0.32.0 -- 2026-03-31

### Added

- Added `leadsTo` temporal operator (#1932)

### Changed

- TLC backend now ensures Apalache distribution is available locally before running TLC
- Improved error propagation when the Rust evaluator fails to start, now shows the actual error instead of `Error: write EPIPE` (#1958)

### Deprecated
### Removed
### Fixed

- Fixed a bug in fairness operators where the effect system would report an error (#1932)
- Fixed TLC backend failing when multiple instances run in parallel (#1949)
- Fixed an issue where the rust evaluator failed to launch on Windows (#1945) 
- Fixed an import issue affecting yargs on node 27 (#1926)

### Security

- Updated `tar` 6→7 to fix critical path traversal and symlink poisoning vulnerabilities (#1957)
- Updated `mocha` 7→11 to fix vulnerabilities in `debug`, `js-yaml`, and `minimatch` (#1957)
- Patched vulnerabilities in `braces`, `cross-spawn`, `ajv`, `ejs`, and others (#1957)

## v0.31.0 -- 2026-02-27

### Added

- Added TLC as an alternative backend to `quint verify` via `--backend=tlc`(#1844)
- Added support for `quint test --backend=rust` to run tests using the Rust backend (#1862)
- Add error handling for rust process termination via signal (#1880)
- The rust backend will now print the seed and trace even on runtime errors and panics (#1879)
- Added support for `quint repl --backend=rust` to use the REPL with the Rust backend (#1891)
- Added out of bounds integer literal detection when serializing input to the Rust backend (#1890)
- Added support for the `--witnesses` flag in the Rust backend (#1889)
- Added support for the `--mbt` flag in the Rust backend (#1896)
- The rust backend will now report per step diagnostics via `q::debug` (#1893)
- Added support for `Nat` and `Int` to rust backend (#1894)
- Added support for the `--n-traces` flag in the Rust backend (#1898)
- Added support for `--invariants` flag in the Rust backend (#1902)
- The rust backend will report diagnostics for the REPL (#1909)
- The rust backend now displays a stack trace on runtime errors (#1910)
- Added support for `--seed` int the REPL CLI (#1912)

### Changed

- Moved LSP-server compilation and analysis to its own worker thread (1876)
- Improved memory allocation profile of LSP-server log messages (#1877)
- Stream JSON in and out or rust evaluator to reduce memory allocations (#1882)
- Improved power set sampling coverage in the Rust backend (#1888)
- Changed default Rust allocator to MiMalloc (#1914)
- Switched the default backend for `quint run` and `quint test` to Rust (#1919)
- Changed the Rust simulator to support only i64 integers instead of BigInts, which remain supported by the TypeScript simulator (#1887)

### Deprecated
### Removed
### Fixed

- Fixed LSP-server stopping if `LOG_LEVEL` is not `NONE` (#1874)
- Fixed LSP-server crashing upon console.{log, error} messages (#1875)
- Fixed integer overflow errors not being reported properly in the Rust backend (#1887)
- Added a warning when checking temporal formulas with Apalache (#1908)
- Fixed a bug related to the progress bar display in single threaded Rust (#1911)

### Security

## v0.30.0 -- 2026-01-19

### Added

- Added support for passing `--seed` to the Rust backend for reproducible simulations (#1827)
- Added simple destructuring of records and tuples, i.e. `val (foo, bar) = my_value` (#1837)

### Changed

- Error messages from `then` failures were improved (#1832)
- Errors referring to an entire definition will now be shown at the definition's name location only (#1833)

### Deprecated
### Removed
### Fixed

- Fixed ITF trace output when using the Rust backend with `--out-itf` (#1823)
- Fixed a crash in the Rust backend when `--nthreads` exceeds `--max-samples` (#1825)
- Fixed a problem where the REPL error reporting showed an incorrect location (#1835)
- Fixed a problem where `expect` would add a stuttering state to the trace (#1846)
- Fixed a problem where tests without and `expect` at the end would be missing
  the last state in the ITF trace (#1846)
- Fixed an edge case with nested operators that had operators as arguments could cause a runtime issue (#1843)
- Fixed a problem in the rust backend where `then` would not record a state to the trace (#1847)

### Security

## v0.29.1 -- 2025-11-11

### Added
### Changed

- Bump Apalache to 0.51.1 (critical bugfix in generics [#3204](https://github.com/apalache-mc/apalache/issues/3204))
  
- Improved performance of small frequently allocated values in the rust backend (#1761)

### Deprecated
### Removed
### Fixed

- Fix an issue where an arbitrary trace was reported as a counterexample in the rust backend (#1802)

### Security

## v0.29.0 -- 2025-09-26

### Added

- Added support for passing commands to the REPL (#1768)
- Added support for running simulations in multiple threads with the rust backend (#1637)
- The REPL now prints a diff between states when it makes a transition (#1783)

### Changed

- Behavior of `oneOf` in the rust simulator now matches the typescript one (#1773)
- The REPL now prints file embedded expressions when executing them (#1774)

### Deprecated
### Removed
### Fixed

- Fixed copying and pasting multi-line expressions from the REPL (#1776)

### Security

## v0.28.0 -- 2025-09-16

### Added
### Changed

- Bump Apalache to 0.50.3 (fix counterexamples for `apalache::generate`)
- Bump Apalache to 0.50.2 (increasing the GRPC message size to 1GB)
- Apalache traces are now normalized (#1760)

### Deprecated
### Removed
### Fixed

- Fixed several issues with the integration of Apalache (#1754)
- Fixed unauthorized errors when downloading the Rust backend (#1763)
- Fixed undefined behavior when non-array options are passed twice in the CLI (#1757)

### Security

## v0.27.0 -- 2025-08-29

### Added

- Added the operator `apalache::generate` to mirror `Apalache!Gen` (see #1455).
- Added parser error for duplicated record fields (#1677)

### Changed

- Bumped Apalache to 0.50.0 (fixing caches for `apalache::generate` [#3147](https://github.com/apalache-mc/apalache/pull/3147)
- Bumped Apalache to 0.49.1 (including support for `apalache::generate` [#3138](https://github.com/apalache-mc/apalache/pull/3138))
- Bumped Apalache to 0.47.3 (including Z3 4.13.4 with linux/arm64 support)

### Deprecated
### Removed
### Fixed

- Fixed Quint hanging if Apalache server exits early (#1729)
- Fixed a problem where the simulators failed to evaluate `oneOf` for nested `setOfMaps` (#1736)
- Fixed a problem where calling `oneOf` in empty sets would still result in an error instead of `false` (#1745)
- Fixed an issue with effect errors not being cleared up properly in the REPL (#1747)

### Security

## v0.26.0 -- 2025-07-14

### Added

- Better diagnostics for common syntax error on map type definitions (#1682)
- Better diagnostics for using reserved keywords and common syntax error on type application (#1696)
- Keywords `from`, `as`, `List` and `Set` can now be used as identifiers (#1696)
- Support for verifying inductive invariants through `quint verify --inductive-invariant my_inv`

### Changed
### Deprecated
### Removed
### Fixed
### Security

## v0.25.1 -- 2025-06-05

### Added

- `quint run` and `quint verify` can now receive multiple invariants through
  `--invariants` and Quint prints which ones were violated in the found
  violation (#1662)

### Changed

- `--out-itf` does not suppress outputs anymore. Shown output amount only depends on `--verbosity` now (#1664)

### Deprecated
### Removed
### Fixed

- Fixed issue on integration with the rust backend (#1683)

### Security

## v0.25.0 -- 2025-05-28

### Added

- Added `--hide` option to hide specific variables from output (#1656)
- Errors from the Rust evaluator now show the corresponding location (#1648)
- Added support for calling `q::debug` with a single argument, which shows both the expression and its value (#1660)
- `quint run` now reports statistics on trace length and the simulation speec in traces/second (#1669)

### Changed

- `oneOf()` now automatically handles empty sets instead of giving an error and has a retry strategy for small sets (#1670)

### Deprecated
### Removed
### Fixed

- Fixed a problem on `pure val`s referring to constants resulting in errors in the Rust evaluator (#1647)

### Security

## v0.24.0 -- 2025-04-08

### Added

- Added a `--flatten` option to `quint compile` to enable compilation of unflattened modules (#1623)
- Added a `main` field to the JSON output of `quint compile` (#1623)
- Added a `--backend` option to `quint run` to enable running the new Rust simulator (#1623)

### Changed
### Deprecated
### Removed
### Fixed

- Init definitions are now properly transpiled into TLA+ without assignments (#1613)

### Security

## v0.23.1 -- 2025-03-10

### Added
### Changed
### Deprecated
### Removed
### Fixed

- Fixed a requirement from the package configuration that would lead to always installing v0.18.3 on node versions > 20 (#1602)

### Security

## v0.23.0 -- 2025-01-24

### Added

- Added a `--witnesses` option to `quint run` that enables counting for how many explored traces each of the given predicates (witnesses) were true (#1562)

### Changed

- Bumped Apalache to 0.47.2 (#1565)
- Changed how an action from `any` gets picked, improving performance significantly (#1582)

### Deprecated
### Removed
### Fixed

- Fixed a problem where calling `setOfMaps()` on empty sets resulted in errors in the simulator (#1561)

### Security

## v0.22.4 -- 2024-11-19

### Added
### Changed
### Deprecated
### Removed
### Fixed

- Changed the `--mbt` variables representation into `mbt::actionTaken` and `mbt::nondetPicks`.
Added those variables to the `vars` field of the ITF json so that they are displayed correctly in the trace viewer.
- Fixed a problem where traces other than the first one when `--n-traces` > 1
  and `--mbt` is true had the incorrect `action_taken` and `nondet_picks` values
  (#1553).

### Security

## v0.22.3 -- 2024-10-28

### Added

- Added a new operator called `getOnlyElement()` to extract elements out of singleton sets (#1525)

### Changed

- Updated grammar rule to allow an optional trailing comma in parameter lists (#1510):
  - Operator calls
  - Constant initialization
  - Operator definitions

### Deprecated
### Removed
### Fixed

- The seed was not being properly printed when the simulator found some runtime errors (#1524).
- Fixed a problem where using `--mbt` resulted in missing data on `nondet_picks`
  due to internal caching (#1531)
- Hashbang lines are now properly highlighted as comments in vscode and in highlight.js.

### Security

## v0.22.2 -- 2024-10-08

### Added

- `quint verify` has the option `--apalache-version` to pull a custom version (#1521)
- Grammar updated with support for an optional leading hashbang (`#!`) line (#1522)

### Changed
### Deprecated
### Removed
### Fixed

### Security

## v0.22.1 -- 2024-09-25

### Added
### Changed
### Deprecated
### Removed
### Fixed

- Some error scenarios when importing files on Windows were fixed (#1498)
- `quint verify` on Windows should now properly start an Apalache server on the
  background (#1499)
- `quint verify` on Linux properly terminates the spawned instance (#1520)

### Security

## v0.22.0 -- 2024-09-09

### Added

- Calling `q::test`, `q::testOnce` and `q::lastTrace` on the REPL now works properly (#1495)

### Changed

- Performance of the REPL was drastically improved (#1495)
- Error reporting was improved for many runtime errors (#1495)

### Deprecated
### Removed
### Fixed

- Sending SIGINT (hitting Ctrl+C) to the run and test commands now actually stops the execution (#1495)

### Security

## v0.21.2 -- 2024-09-09

### Added

- In the `verify` command, add warning if `--out-itf` option contains `{test}` or `{seq}` as those have no effect since Apalache only produces a single trace (#1485)
- The `run` and `test` commands now display a progress bar (#1457)

### Changed

- Performance of incrementally checking types (i.e. in REPL) was improved (#1483).
- In the `run` and `test` commands, change placeholders from `{}` to `{test}` and from `{#}` to `{seq}` (#1485)
- In the `run` command, auto-append trace sequence number to filename if more than one trace is present and `{seq}` is not specified (#1485)
- In the `test` command, rename `--output` to `--out-itf`

### Deprecated

- In the `test` command, deprecate `--output` option in favour of `--out-itf`, add hidden alias for the former (#1485)

### Removed

- In the `test` command, stop enforcing `.itf.json` extension (#1485)

### Fixed

- Bumped GRPC message sizes to 1G (#1480)
- Fix format of ITF trace emitted by `verify` command (#1448)
- Relax uppercase check for types qualified with a namespace (#1494)
- Fixed file loading from imports on Windows (#1498)

### Security

## v0.21.1 -- 2024-07-29

### Added
### Changed
### Deprecated
### Removed
### Fixed

- Fixed an issue that caused high memory usage on exploration (#1465)

### Security

## v0.21.0 -- 2024-06-16

### Added

- Added an `--n-traces` option to the `run` subcommand so multiple traces can be
  produced in a single CLI call (#1365).

### Changed
### Deprecated
### Removed
### Fixed

- Fixed a problem where random numbers were internally produced without being
  used. This affects behavior of randomness, and therefore same seeds will
  behave differently before and after this version (#1453).

### Security

## v0.20.0 -- 2024-05-22

### Added

- Added an experimental `--mbt` flag to produce metadata that is useful for
  Model-Based Testing (#1441).
- Added the `allListsUpTo`, a limited but computable version of `allLists` (#1442)

### Changed

- Shadowing is a bit less agressive. This should improve readability of variable
  names after compilation, i.e. in Apalache and some simulation errors, and in
  TLA+ produced from the `compile` command (#1444).

### Deprecated
### Removed
### Fixed
### Security

## v0.19.4 -- 2024-05-14

### Added
### Changed
### Deprecated
### Removed
### Fixed

- Fixed a bug introduced in v0.19.3 where the analyzer would crash if there were
  some specific type errors (#1436)

### Security

## v0.19.3 -- 2024-05-07

### Added

- Added static analysis checks to ensure proper usage of `nondet` and `oneOf` (#1431).

### Changed
### Deprecated
### Removed
### Fixed
### Security

## v0.19.2 -- 2024-04-09

### Added
### Changed
### Deprecated
### Removed
### Fixed

- Fix a problem where empty tuples were not parsed as valid types, only as
  values (#1421).

### Security

## v0.19.1 -- 2024-04-01

### Added
### Changed
### Deprecated
### Removed
### Fixed

- Fix a problem where sum types with no parameters were being printed with
  either Quint's unit type `()` or Apalache's unit type `"U_OF_UNIT"` (#1416).

### Security

## v0.19.0 -- 2024-03-25

### Added

- Added polymorphic type declarations, allowing abstracting commonly used data
  types like `Option[a]` and `Result[err, ok]`. Note that this is not yet
  supported by `verify`. (#1298)
- Added `compile` subcommand, allowing compiling specs to TLA+ (via Apalache)
  and to a JSON format. (#1309, #359)

### Changed

- The latest supported node version is now bounded at <= 20, which covers the
  latest LTS. (#1380)
- Shadowing names are now supported, which means that the same name can be redefined
  in nested scopes. (#1394)
- The canonical unit type is now the empty tuple, `()`, rather than the empty
  record, `{}`. This should only affect invisible things to do with sum type
  constructors. (#1401)

### Deprecated
### Removed
### Fixed

- Removed a dependency causing deprecation errors messages to be emitted.
  (#1380)
- Fixed a type checker bug causing too general types to be inferred (#1409).
- Fixes serialization of Sets in JSON outputs (#1410).

### Security

## v0.18.3 -- 2024-02-08

### Added
### Changed
### Deprecated
### Removed
### Fixed

- Erroneous effect checking failure resulting from invalid occurs check. This
  error prevented some valid specs from being simulated or verified (#1359).
- Regression on ITF production, where we stopped producing ITF traces on
  successful runs (#1362)

### Security

## v0.18.2 -- 2024-01-26

### Added
### Changed

- Improved error reporting for runtime errors during simulation (#1349).

### Deprecated
### Removed
### Fixed

- Fixed type checker to account for type constraints on annotated operator
  parameters when checking operator bodies (#1177).

### Security

## v0.18.1 -- 2024-01-16

### Added
### Changed
### Deprecated
### Removed
### Fixed

- Fixed parsing of qualified type constructors, which were being misinterpreted
  as type variables when the name of the qualifying module started with a
  lowercase letter (#1337).
- Fixed an issue where, sometimes, runtime errors were not reported in
  simulation (#1339)

### Security

## v0.18.0 -- 2024-01-03

### Added

- Add a run operator `A.expect(P)` to test the state predicate `P` in the state resulting from applying action `A` (#1303)

### Changed

- Change in `A.then(B)`: If `A` returns `false`, `A.then(B)` fails (#1304)

### Deprecated
### Removed
### Fixed

- Detect import paths that only differ in capitalization (#1295)

### Security

## v0.17.1 -- 2023-12-05

### Added

- Add a `q::debug` built-in function for printing values to stdout (#1266)

### Changed
### Deprecated
### Removed
### Fixed

- The effect checker now distinguishes variables from different instances (#1290)

### Security

## v0.17.0 -- 2023-12-04

### Added

- When an input file only one module, it will be inferred as the main module (#1260)
- Sum types are now supported when running `verify` (#1034)

### Changed
### Deprecated
### Removed
### Fixed

- Produce proper error messages on invalid module name (#1260)
- Fix JSON output when running multiple tests (#1264)
- Topological sorting of modules (#1268)
- The effect checker will now check for consistency of updates across different
  cases inside `match` (#1272)
- Fix problems in the integration of sum types in `run`, `test`, and `verify` commands (#1276)
- Fix some corner cases with the usage of complex expressions inside `assume`
  and `import (...)` (#1276)
- Fix incorrect type checking failure from interference between sum types
  sharing variant labels (#1275)
- Fix the IDs generated for operator definition bodies (#1280)
- Fixed missing support for sum type variants in ITF traces (#1281)

### Security

## v0.16.0 -- 2023-11-20

### Added

- Support for sum types in type checking and simulation (#244).

### Changed
### Deprecated
### Removed

- The long deprecated union types have been removed, in favor of the new sum
  types (#1245).

### Fixed
### Security

## v0.15.0 -- 2023-11-08

### Added
### Changed

- Error messages for `val` vs `def` and `pure val` vs `pure def` errors are clearer (#1208)
- `quint run` prints the random seed even if no bug was found (#1213)
- Error reporting was changed to show more errors at a time, instead of having a lot of phases (#1220)

### Deprecated
### Removed
### Fixed

- Fixed internal bugs in the effect checker that could cause an incorrect effect
  to be inferred or error to be reported (#1203)
- Fixed propagation of `checker.tuning` Apalache config file key for `quint
  verify` (#1216)
- Fixed a problem where errors in one file were being reported in another file
  that imported it (#1224).
- Fixed a problem where some errors were not being reported in the REPL (#1223)

### Security

## v0.14.4 -- 2023-10-02

### Added

- Added `--random-transitions` flag for `verify`, enabling symbolic simulation
  through Apalache (#1188)

### Changed

- Changed syntax for unpacking tuples in lambda parameters (#1202)

### Deprecated
### Removed
### Fixed

- Fixed a problem where state variables from instances didn't work properly in the REPL (#1190)
- Fixed a problem where referencing constants from an instance could cause a crash (#1191)

### Security

## v0.14.3 -- 2023-09-19

### Added

- Added `--temporal` flag for `verify`, enabling temporal property verification
  through Apalache (#1154)

### Changed

- Introduce frames on actions in the verbose output. The verbose output has changed! (#1158)
- The ITF traces always serialize integers as `{ '#bigint': 'num }`  (#1165)

### Deprecated
### Removed
### Fixed

- Fixed a problem where an error was thrown when a name from an importing module
  shadowed a nested name from the imported module (#802)
- Fixed a problem where tests were ignored if they are not defined directly in
  the main module - that is, they were imported (#1161)
- Fixed a type checker bug where the inferred type was too general for nested
  definitions, which prevented running `verify` (#1166).

### Security

## v0.14.2 -- 2023-09-06

### Added
### Changed
### Deprecated
### Removed
### Fixed

- Fixed a problem where importing the same definition under multiple different
  names would cause a crash (#1142)
- Fixed a problem where importing a module in the REPL would prevent state
  variables from having their values persisted between evaluations (#1146)

### Security

## v0.14.1 -- 2023-08-28

### Added
### Changed
### Deprecated
### Removed
### Fixed

- Fix problem with broken dependency by pinning versions (#1129)

### Security

## v0.14.0 -- 2023-08-25

### Added

- The `verify` command now automatically acquires the Apalache distribution and
  starts the server, if the server is not already running (#1115)

### Changed

- Module management was rewritten, and instances should behave much better in
  the simulator, REPL, and in integration with Apalache (#1119)

### Deprecated
### Removed
### Fixed

- Fixed a problem where definitions were not properly loaded in the REPL when
  the main module was provided in the CLI argument (#1112)

### Security

## v0.13.0 -- 2023-08-03

### Added

- `quint repl` produces an evaluation trace on errors too (#1056)
- `S.setOfMaps(Int).oneOf()` is now supported (#1060)
- `quint run` produces a friendlier message when it meets a `const` (#1050)

### Changed

- The behavior of `oneOf` has changed, existing seed values for `quint test`
  can exhibit different behavior than before (#1060)
- `APALACHE_DIST` no longer needed to run `quint verify` (#1075)
- Record field labels that include `::` are now illegal and raise a syntax error
  (#1086)

### Deprecated
### Removed

- Operator `repeated` (#1026)

### Fixed

- Fix bug where `export` for a qualified import would not work (#1030)
- Fix a problem where name resolution would fail to flag name errors for
  non-exported names in incremetal evaluation in REPL (#1031)
- Do not fail on a bug in error formatting (#1063)
- Fix unhandled error messages during parsing and typechecking on the Apalache
  server (#1074)
- Fix a problem where some definitions would have to be exported from the
  main module in order for the REPL and the simulator to load them (#1039 and #1051)
- Invalid arities when applying record and tuple operator no longer cause a crash (#1054)

### Security

## v0.12.0 -- 2023-07-06

### Added

- Support out of order definitions (#1008)
- Restructure of name resolution, improving performance significantly for large
  specs (#1011)

### Changed
### Deprecated
### Removed
### Fixed

- An error is now reported when multiple modules are declared with the same name (#1020)

### Security

## v0.11.4 -- 2023-06-28

### Added
### Changed
### Deprecated
### Removed
### Fixed

- Fixed a bug in the verbose trace output of REPL (#993)

### Security

## v0.11.3 -- 2023-06-23

### Added
### Changed

- New definitions typed in the REPL are now incrementally analyzed, improving
  performance significantly (#952)
- New expressions and definitions typed in the REPL are now incrementally
  compiled, improving performance (#968)
- Static analysis performance is significantly improved for large specs (#970)

### Deprecated
### Removed
### Fixed

- Fixed a bug where sometimes static analysis would flag a mode error where
  there isn't one (#960)
- Fixed the behavior of `slice` for the case `l.slice(length(l), length(l))`
  (#971)
- Fixed a bug where definitions with nested definitions could have their
  inferred type be too general.

### Security

## v0.11.2 -- 2023-06-15

### Added
### Changed

- New expressions typed in the REPL are now incrementally analyzed, improving
  performance significantly (#930)

### Deprecated
### Removed
### Fixed

### Security

## v0.11.1 -- 2023-06-01

### Added

- The `verify` command prints counterexamples on deadlocks and invariant
  violations (#914)

### Changed
### Deprecated
### Removed

### Fixed

- Fixed a bug in trace reporting by `quint run` (#913)

### Security

## v0.11.0 -- 2023-05-24

### Added

- Pretty-printing of expressions in REPL (#870)
- Spread syntax for record updates (#880)
- Save ITF traces in `quint test` (#884, #890)
- Initial integration with the Apalache server (#871)
- Support `import... from` for instances (#899)
- Modules can now have docstrings (#902)

### Changed
### Deprecated
### Removed
### Fixed

- Fix two problems that prevented docstrings to be parsed into the proper IR
  component (#902)

### Security

## v0.10.0 -- 2023-05-04

### Added

- Modules and definitions can now be exported (#771)
- Non-deterministic tests are run multiple times similar to {Quick,Scala}check (#786)
- `quint run` returns a non-zero exit code on invariant violation and errors (#793)
- Support for imports from files: `import ... from <filename>` (#800)
- suppress comments in REPL (#806)
- `quint repl` is printing the same version number as returned by `quint --version` (#804)
- add the command `.seed` in REPL (#812)
- fix `quint run` to output compile errors again (#812)
- add the precursor of the standard library in the form of spells (#827)
- cache top-level `pure val` (#837)
- support for higher-order operators in REPL/simulator (#845)
- introduce `reps` as an alternative to `repeated` (#855)
- More data is now output in most commands when `--out` is provided (#852)
- Mock command `verify` for running Apalache in the future (#787)

### Changed

- The ITF export adds output similar to Apalache (#780)

### Deprecated

- `repeated` is deprecated in favor of `reps` (#855)

### Removed

- `notin` is no longer a builtin operator (#814)
- `--with-lookup` command (#850)

### Fixed

- Proper errors are now reported when a lambda returns an operator (#811)
- Fix `quint run` to output compile errors again (#812)
- Fix the record constructor, so the key order does not matter (#839)
- `quint test` shows compile errors, if they occur (#841)
- Fix the bug that occurred when caching `pure val` (#844)

### Security

## v0.9.1 -- 2023-04-04

### Added
### Changed
### Deprecated
### Removed
### Fixed

- `test` command now exits with non-zero code on test failures (#772)

### Security

## v0.9.0 -- 2023-04-03

### Added

- detailed run output on `run --verbosity=3` (#748)
- detailed run output on `test --verbosity=3` (#755)
- detailed run output in REPL on `.verbosity=3` (#764)

### Changed

- using a controllable pRNG (#767)

### Deprecated
### Removed

- remove `foldr` (#760)

### Fixed

- effects no longer break when applying constant operators (#759)
- number highlighting in vim (#765)
- the simulator supports really big numbers, e.g., 256-bit (#767)

### Security

## v0.8.0 -- 2023-03-24

### Added

- short-circuiting for `implies` (#717)
- improve the summary output of `run` (#719)
- support for tuple unpacking in the simulator (#720)
- instances are now fully supported (#725)
- save the run results to ITF (#727)
- imports can now be qualified (#742)

### Changed

- The syntax for instances is now similar to imports (#739)

### Deprecated
### Removed
### Fixed

- Heisenbugs in `nondet x = oneOf(S)` should not happen (#712)
- REPL doesn't show unecessary namespaces for variable names anymore (#739)

### Security

## v0.7.0 -- 2023-03-09

### Added
### Changed

- Inferred effects are now properly quantified (#658)
- Lambda parameters were promoted so they can now have their own errors, types and effects (#689)

### Deprecated
### Removed

- Nested modules are no longer supported (#674)

### Fixed

- Modes for nested definitions are now properly checked (#661)
- All basic operators can now be used with temporal formulas (#646)
- Effect checking performance for large specs is massively improved (#669)
- A module can no longer import or instance itself (#676)

### Security

## v0.6.0 -- 2023-02-22

### Added

- command `test` to run unit tests (#634)
- command `run` to run stateful simulations (#659)
- option `--with-lookup` of the command `parse` (#639)

### Changed

- `docs` subcommand now outputs generated docs to stdout (#617)
- Mode errors are better explained and include a fix suggestion (#619)
- Typechecking now reports errors when instance overrides are not compatible with
  the original definition (#622)
- Effect errors for multiple updates of the same variable are clearer and more precise (#641)

### Deprecated
### Removed

- REPL does not support nested modules any longer (#621)

### Fixed

- REPL avoid name clashes in different modules (#621)
- REPL session is now a proper Quint file (#621)
- A regression in REPL caused by multiple modules (#650)

### Security

### Documentation

- the [Prisoners puzzle](./examples/puzzles/prisoners) (#634)

## v0.5.5 -- 2023-02-03

### Added

 - Change the grammar to support multiple modules (#547)
 - Change static analysis to support multiple modules (#559)
 - Add an example that specifies the Solidity Coin contract (#576)
 - A work-in-progress example on Solidity's Simple Auction (#573)
 - Parse `100_000_000` and `0xabcd`, `0xAB_CD` as integers (#580)

### Fixed

 - The parser complains about junk in the end of file (#603)
 - Fix a confusing error message in assignments (#606)
 - REPL compiles unsupported operators and issues runtime errors (#604)

## v0.5.4 -- 2023-01-24

### Changed

- Re-release of v0.5.3 with proper packaging

## v0.5.3 -- 2023-01-24

### Added

- A few productivity hacks in REPL (#557)

- Operator `fail` (#552)

### Changed

- `assert` is now an action operator, not a run operator (#542)

## v0.5.2 -- 2023-01-17

### Added

- Hello world tutorial (#510)

### Fixed

- Fix the order of `foldr` in REPL (#536)
- Fix priority for `a^b` and a few other infix operators (#465, #533)

## v0.5.1 -- 2023-01-13

### Fixed

- Fixed REPL output for maps (#497)
- REPL reporting a runtime error on `0^0` (#492)
- Improved how documentation is produced for VSCode compatibility (#485)
- Enable access to builtin documentation parsed from `builtin.qnt` (#485)
- The effect and mode checkers no longer complain about runs (#505)
- Fixed missing lodash dependency (#484)

### Added

- A tutorial on integers (#495)

## v0.5.0 -- 2022-12-22

### Fixed

- Updated installation documentation (#471)
- The tutorial on Booleans now comes in markdown and CodeTour (#517)


### Added

- Added C-like type signatures (#102)

## v0.4.0 -- 2022-12-22

### Added

- Added beginner tutorial based around REPL (#400)
- Added API documentation for builtin operators (#386)

### Changed

- Project renamed to `quint` (#458)
- REPL can now receive input that includes its prompt (#430)
- Calling `quint` without an argument now starts the REPL (#445)
- Renamed vscode plugin package to `quint-vscode` (#463)
- Renamed `quint` package to `@informalsystems/quint`, establishing it under the
  `informalsystems` organization.

### Fixed

- Return exit code 1 when typechecking fails (#389).
- Fixed static checks of polymorphic operators (#447)

## v0.3.0 -- 2022-12-05

- Began keeping CHANGELOG
