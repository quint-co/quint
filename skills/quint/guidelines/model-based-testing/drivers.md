# Replay traces against the implementation

Start each trace with fresh implementation state. Map each action to an
API call or external event. Match each input variant once to extract its
fields. Compare the effects you read from the API with the model's
expectations after each observable step. Never copy expected values into
the actual result.

Control external inputs through existing test interfaces. For retries,
let a fake provider go silent and advance a fake clock. Let the real
retry policy decide whether to issue another request. Check the request
count and the final error.

If you cannot force a required interleaving, report the gap. A sequential
replay cannot establish coverage of a race. Propose the smallest change
that would give the test control over the event. Leave production code
free of instrumentation.

Name the test files and any connector you write as [the file layout](../artifacts.md#name-the-driver-tests) says.

## Rust

Use [Quint Connect](https://quint.sh/posts/quint_connect). Implement
`Driver::step` to dispatch each action and its inputs. Implement
`State::from_driver` to read the actual state in the shape of the model's
observable fields. Return a fresh driver from each test function.

If the model records `call`, return
`Config { nondet: &["call"], ..Config::default() }` from `Driver::config`.
For the [charge example](trace-generation.md#preserve-a-fixed-replay),
match `Init` and `Charge(id)` in `switch!`. In Quint Connect 0.1.2, this
macro requires a direct dependency on `anyhow` in the test crate.

The `spec` path is relative to the crate root, where `cargo test` runs the test.
In a workspace member, the path starts with `../` for each level below the project root.

- For random samples, use `#[quint_run(spec = ".quint/specs/payments/payments.qnt", max_samples = 50, max_steps = 30, seed = "0x2a")]`.
- For a fixed replay, use `#[quint_test(spec = ".quint/specs/payments/payments_test.qnt", test = "retryTest")]` with the name of the run.

Set `QUINT_VERBOSE=2` to inspect the first difference.

## Available connectors

| Language | Library | What to know |
| --- | --- | --- |
| **Rust** | **[Quint Connect](https://github.com/quint-co/quint-connect)** | **The official library, maintained by the Quint team** |
| C# and .NET | [Quint.Net](https://github.com/martynovs/quint.net) | Targets .NET 10 and works with any test framework |
| Clojure | [quint-connect-clj](https://github.com/aldebogdanov/quint-connect-clj) |  |
| Elixir | [Quint Connect for Elixir](https://github.com/marquesds/quint-connect) | Replays traces in ExUnit |
| Go | [quint-connect-go](https://github.com/senna-lang/quint-connect-go) | Uses only the standard library and runs from `go test` |
| Go | [quint-mbt-go](https://github.com/sa-ha/quint-mbt-go) | Uses only the standard library, with a README in Japanese and English |
| Go | [gotogether](https://github.com/chucklehead-dev/gotogether) | Also checks the code under simulated faults and in production. Not released yet |
| Java | [quint-connect-java](https://github.com/nsyee/quint-connect-java) |  |
| MoonBit | [quint-connect-moonbit](https://github.com/mizchi/quint-connect-mbt) | Experimental |
| OCaml | [ocaml-quint-connect](https://gitlab.com/nomadic-labs/ai-harness/ocaml-quint-connect) | Hosted by Nomadic Labs, and checks traces in Alcotest cases |
| Python | [pytest-quint-connect](https://github.com/gigaverse-app/pytest-quint-connect) | A pytest plugin |
| Python | [quint-connect-py](https://github.com/HayaoSuzuki/quint-connect-py) | For CPython 3.14 and 3.15 |
| Scala | [quint-connect-4s](https://github.com/usabarashi/quint-connect-4s) | For Scala 3 |
| Solidity | [quint-sol-connect](https://github.com/lelantos-org/quint-sol-connect) | Replays traces against a contract inside `forge test` |
| Swift | [Quint Connect for Swift](https://github.com/LegacyCodeHQ/quint-connect-swift) |  |
| TypeScript | [@firfi/quint-connect](https://github.com/dearlordylord/quint-connect-ts) | On npm, with a plain API and an Effect API |
| Zig | [Quizz](https://github.com/amoghyermalkar123/quizz) |  |

## Other languages

Use a compatible connector when available. Otherwise build a small ITF
connector named `quint-connect` in the target language. Reuse the project's test runner and any
existing ITF reader.

Read each trace's `states` in order. Use the initial state to initialize
the driver and check the starting conditions. For each subsequent state,
read the action and inputs from `call` when present. Otherwise use
`mbt::actionTaken` and the required picks from `mbt::nondetPicks` in
simulator traces. Decode only the fields needed for dispatch and comparison.
Fail on an unknown action or missing input.
