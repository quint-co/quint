# Model a system in Quint

To build a spec, choose a guide for the input and follow the shared modeling steps below.
To audit a finished spec, go directly to the [review guide](review.md).
For syntax, operators, the CLI, and `basicSpells`, see the [language reference](../language/index.md).

---

## Pick the flow

Choose the guide that matches the user's starting point.

| Starting point | Flow | Guideline |
|---|---|---|
| Only an idea / informal proposal, built interactively with the user | **from nothing** | `from-nothing.md` |
| A written requirements / functional-spec document | **from requirements** | `from-requirements.md` |
| Source code (Rust, Go, TypeScript, …) | **from code** | `from-code.md` |
| An existing TLA+ specification | **from TLA+** | `from-tlaplus.md` |
| A finished `.qnt` spec to audit | **review** | `review.md` |

If the starting point is ambiguous (e.g. "a design doc with some pseudocode"), ask the user
which source is authoritative before picking — the intake differs materially.

---

## Shared modelling spine

The four build flows share these steps. Start with the actors and operations
you identified during intake. For each operation, list the state it reads
and writes. Record assumptions about communication, failures, time, and participants.

Two principles hold throughout:

- **Executable from the first line.** Quint specs run immediately — you validate design
  decisions as you make them, not at the end. Never build more than one step without
  verifying the previous one: `quint typecheck`, **then `quint run`**. Typecheck is not
  enough — a spec can typecheck and still fail to *execute*, which defeats the whole point of
  an executable spec. The trap to watch for: a **`const` not given a value** typechecks but
  cannot run — `quint run` fails with `Uninitialized const`. To make the spec runnable,
  **instantiate the const in a concrete instance module** —
  `module spec_3 { import spec(C = Set(1,2,3)).* }` — and run *that* module. (`assume` documents a
  premise; it does not supply a value — see Step 1 and `../language/simulations.md`.)
  After each addition, actually run it — if you can't `quint run` the module, it isn't done.
  For standalone modeling and review, use `quint run` unless the user requests model checking.
  For verification and bug finding, follow the [verification guide](../verification/index.md) to select checks.
- **Choose the granularity of the model.** Keep states distinct when the
  difference can affect a property or a scenario in scope, even several
  steps later. Combine steps when the intermediate state and any
  interactions it allows make no difference to either.

  Model an atomic transfer as one action. If a retry can occur between
  the debit and the credit, splitting the transfer lets you check for
  duplicate debits. Record the pending transfer so the model can retry
  the same request before the credit.

#### Reference examples

Choose the example in `../../examples/` that matches how the components
coordinate. Read it for state grouping, guarded actions, and properties.

| Example | Coordinates by… | Read it when modelling… |
|---|---|---|
| `../../examples/tendermint/` | **message passing** (`choreo::` broadcast/send; real BFT consensus) | **any distributed protocol where parties exchange messages** — consensus, BFT, replication, atomic commit, leader election, reliable broadcast/gossip, request/response, a mempool. This is the **default** reference for distributed systems. Shows: grouped `Id -> LocalState` (Step 2), guarded transitions (Step 4), `choreo::cue` listen/act split, safety invariants (`agreement`/`validity`) + an accountability/liveness angle + a counterexample demo (Step 5), `const`-instantiation, and test separation. Its banner has a "quick read" path so you needn't read all ~760 lines. See also Step 2's "When to use Choreo" and `../language/choreo.md`. |
| `../../examples/ewd426.qnt` | **shared state** (no messages) | systems whose parts coordinate through **common state** rather than messages — mutexes/locks, token rings, shared registers, self-stabilization, anything where a process reads its neighbours/the environment directly. Shows: grouped-map state (Step 2), guarded `step` (Step 4), `const`-instantiation, and `temporal` **liveness** properties (Step 5). |

If a system has both (e.g. message-passing nodes that also touch a shared ledger), start from
**tendermint** (the message-passing structure dominates) and add shared state as its own `var`,
per Step 2. Plain message *soup* (`Set[Msg]`) without the Choreo framework isn't a separate file —
Choreo's broadcast is soup underneath, so `tendermint/` is also the reference for that shape (read
the state decls + a guarded transition; the `choreo::` wrapper is the only added layer).

### Step 1 — Separate concerns

Partition the understanding into three layers. Keeping them apart is what makes a spec
testable; mixing them is the most common source of untestable specs.

- **State machine** — variables, initialization, transitions → `var`, `init`, actions
- **Functional logic** — pure computations: guards, quorum checks, state updates → `pure def`
- Use `invariant` for safety, `observation` for reachability, and `temporal` for liveness.

Also pin down the **system-model assumptions** — they shape every invariant built on top.
Encode them as **`const` declarations**. To actually *check* an assumption (e.g. a quorum
condition like `2 * f < n`), write a **`run` test** that asserts it — the `assume` keyword
*documents* a premise but is not enforced, so don't rely on it as a check (see the language reference's
`## Assume` for why and the `run`-test pattern). Use the same checklist for all four build flows.

| Concern | Questions to answer |
|---|---|
| **Communication** | **How do the actors communicate — messages or shared state? If messages: reliable or lossy? ordered or unordered? broadcast or point-to-point?** (The other shaping question — answer it right after actors; it picks the message medium in Step 2 and, with the actor count, settles the Choreo decision.) |
| **Failures** | Crash-stop? Crash-recovery? Byzantine? What fraction `f` of `n`? |
| **Time** | Synchronous? Asynchronous? Partial synchrony? Are timeouts modelled? |
| **Actors / Participants** | **Who are the actors and roles, and what local state does each hold?** (This is the most concrete intake question — answer it first; it feeds Step 2's `Id -> LocalState` shaping directly.) Fixed membership or dynamic? How many processes? |

If an assumption is wrong, every property built on it is wrong — surface them before building.

### Step 2 — Shape the state

#### Choose domain types

Use a named variant for each alternative in a closed choice. Attach data
only to the variant that needs it. Give absence its own variant.

```quint
type Model = A | B
type Removal = KeepAll | Remove(Model)

pure def keep(m: Model, choice: Removal): bool =
  match choice {
    | KeepAll => true
    | Remove(target) => m != target
  }
```

Pass the choice once. Match on it to recover the target. Keep integers for
quantities, strings for text, and meaningful IDs for identity.

Use a list for ordered events, including repeated callbacks. If only the
number of occurrences matters, use a count per event. Use a set only when
both order and repetition have no effect on the property.

#### Group state by actor

- Use a record for a single actor and an `Id -> LocalState` map for several
  actors of the same kind. For actors that can change roles, define
  `type Role = Coordinator | Participant` and store `role: Role` in the record.
- Keep the network separate from local state. Preserve delivery order and
  duplicate counts whenever they can affect the outcome.
- Choose the communication model before writing transitions.

**Group cohesive state into a record** and let the functional layer operate on that record — this is
the recommended shape, because most of the time the variables that describe one entity *are*
cohesive, and grouping keeps the functional layer clean and the invariants readable. Keeping
variables flat is the deliberate exception, not a co-equal default:

- **Group into a record when** the fields are the local state of one entity (a node's phase + log +
  vote), are always passed together, or an invariant relates several of them. This is the usual case.
- **Keep flat (separate `var`s) only when** the variables are genuinely independent concerns that
  change on their own, or the spec is small enough that grouping adds no clarity. (Some canonical
  examples, e.g. `ewd840`, keep per-field maps flat because the fields don't form an obvious unit.)

**The cohesive case — one unit:**

```quint
type NodeId = int
type State = {
  balances: NodeId -> int,
  members:  Set[NodeId],
}

var state: State
```

The `apply…` pure functions take and return `State`; actions assign the next-state record directly
(`state' = applyTransfer(state, …)`). No per-field reassembly.

**Scaling to N instances** — when there are N actors, the record describes **one** actor's
local state, and the variable becomes a map keyed by actor id. The pure functions are
**unchanged** — they still operate on a single `LocalState`; only the wiring around them
changes:

```quint
type NodeId = int
type Phase = Idle | Active
type LocalState = { phase: Phase, balance: int, voted: bool }
var nodes: NodeId -> LocalState
```

| | One instance | N instances |
|---|---|---|
| state var | `var state: State` | `var nodes: NodeId -> LocalState` |
| pure fns | `can…(State, …): bool` + `apply…(State, …): State` | `can…(LocalState, …): bool` + `apply…(LocalState, …): LocalState` — same shape |
| action read | reads `state` | `nodes.get(id)` |
| action write | `state' = applyOp(state, …)` | `nodes' = nodes.set(id, applyOp(nodes.get(id), …))` |
| `init` | one record literal | `NODES.mapBy(_ => <record>)` |

The guideline, stated once: **group cohesive state into a record (one var for one unit, an
`Id -> LocalState` map for N), and keep genuinely independent concerns — the message soup, a shared
registry — as their own separate vars**, never crammed into the per-instance record. Reach for flat
per-field vars only when the fields don't cohere into a unit.

For shared memory, let processes access the common state directly.
For a FIFO channel, use a `List[Message]` per channel. Check whether
merging two identical messages would change a delivery or a retry before
choosing `Set[Message]`.

#### Default to Choreo for distributed protocols

Prefer Choreo for distributed protocols when its communication model fits.
If its message set would hide repeated deliveries or reorder a queue,
model the required behavior explicitly.

Use plain Quint for a single actor or shared memory. For a small protocol,
weigh the extra Choreo declarations against the message handling they simplify.

If plain Quint and Choreo both fit, explain the trade-off in the type sketch.

When Choreo fits, the per-process state still follows the grouping rule above — Choreo just
supplies the messaging and handler scaffolding around it. See
`../language/choreo.md` for the framework's API and patterns, and
**`../../examples/tendermint/`** for a complete, runnable Choreo spec — real BFT consensus
demonstrating the `choreo::cue` listen/act split, `agreement`/`validity`/`accountability`
invariants, and `with_cue`-based tests in a separate `tendermint_test.qnt` (run via
`--main=valid`).

For standalone modeling, review state grouping and the choice of Choreo with
the user. Get explicit approval of the type sketch before writing logic.

During bug finding, derive the types and grouping from the source. Record
assumptions and proceed without a type review. Ask only when an unresolved
choice changes the property under investigation. Follow the project's
permission rules in both workflows.

Typecheck the types and `var` declarations before Step 3.

### Step 3 — Write the functional logic (pure functions)

Implement each operation's logic as `pure def`s — they take the state record and arguments and
return plain values, so you can exercise them in the REPL with hand-built states. Split the two
distinct questions a transition answers:

- **Can it happen?** — a `pure def … : bool` guard (the precondition).
- **What's the resulting state?** — a `pure def … : State` that computes the next state, *assuming*
  the guard holds.

```quint
pure def canTransfer(s: State, from: NodeId, recipient: NodeId, amount: int): bool =
  amount > 0 and from != recipient and s.balances.get(from) >= amount

pure def applyTransfer(s: State, from: NodeId, recipient: NodeId, amount: int): State =
  { ...s, balances: s.balances.setBy(from, b => b - amount)
                              .setBy(recipient, b => b + amount) }
```

Write signatures first (stub the bodies), typecheck, then fill in one function at a time and
exercise each in the REPL with a hand-built state before moving on. If the output surprises
you, the function has a bug — fix it before wiring it into the state machine.

> Keep the guard separate from the update because they are separate facts about the operation: one
> says *when* it is allowed, the other says *what it does*. The action (Step 4) uses the guard to
> decide whether it fires at all. A single `pure def` returning `{ success, newState }` — handing
> back the unchanged state when the guard fails — fuses the two and pushes the action toward a no-op
> branch; prefer the split. (If a *failed* operation is itself something the system observes and
> reacts to, model that failure as its own guarded action, not as a fallback.)

### Step 4 — Wire the state machine (guarded actions)

An action puts the guard and the update together in one `all { ... }`: the guard gates whether the
action fires, the update sets the next state. When the guard is false the action is **disabled** —
it does not fire and does not change anything. No `success` flag, no no-op branch.

```quint
action init: bool = all {
  state' = { balances: NODES.mapBy(_ => INITIAL_BALANCE),   // pre-populate every map
             members: NODES },
}

action transferAction(from: NodeId, recipient: NodeId, amount: int): bool = all {
  canTransfer(state, from, recipient, amount),          // guard — disables the action when false
  state' = applyTransfer(state, from, recipient, amount),
}
```

A disabled action is the faithful model of "this cannot happen in this state." Resist adding a
blanket `else` / `unchanged_all` fallback to keep things moving — that puts a transition in the
model that the real system can't take, which is a modeling inaccuracy regardless of what you do
with the spec afterward.

An action and a `pure def` cannot share a name. Pre-populate every map in `init` — `.get()` on an
absent key is undefined behavior. See the language reference for the full list of such gotchas.

### Step 5. Check reachability and safety

Declare an `observation` for each major action. Pick a state that the action
can reach and that `init` excludes. If several actions can reach that state,
use an [action flag](../language/patterns.md) to tell which one ran.
Declare safety properties as invariants.

```quint
observation someBalanceChanged =
  state.members.exists(n => state.balances.get(n) != INITIAL_BALANCE)
invariant noNegativeBalances =
  state.members.forall(n => state.balances.get(n) >= 0)
```

A normal run checks invariants and counts how many sampled traces reach
each observation. To inspect a path, use `--observation` to stop at the first
matching trace.

```sh
quint run spec.qnt --max-steps 10
quint run spec.qnt --max-steps 10 --observation someBalanceChanged
```

A hit establishes reachability. Zero hits leave reachability open. Check
guards, initial values, and step limits before changing the model.

See [simulation](../language/simulations.md) for temporal properties and
[requirements](from-requirements.md) for guidance on prioritizing properties.

### Step 6 — Compose `step` and simulate

Give each operation an action that can run whenever its guard holds.
Let `step` choose the operation and inputs. Put a fixed sequence in a named
`run` in a separate test module. Both paths call the same actions.

```quint
action step: bool = {
  nondet from = NODES.oneOf()
  nondet dst  = NODES.oneOf()   // `dst`, not `to` (a built-in) — see the language reference
  any {
    transferAction(from, dst, 10),
    // other actions…
  }
}
```

- Record observation counts and investigate any missing coverage.
- Inspect each step of the trace that violates the invariant.

#### A guarded model can reach a state where nothing is enabled

Because actions are guarded (Step 4), the model can reach a state with **no enabled action**. The
trap during a build: **`quint run` does not detect deadlocks** — it stops early and prints `[ok] No
violation found` with a trace shorter than `--max-steps`. A short trace is the only hint, and the
run reads as success, so watch trace length when you expect the protocol to keep going.
Inspect short traces with `quint run` as you build the model.

Whether reaching such a state is correct depends on the system: one that should keep serving must
never get stuck, while one that genuinely finishes (everyone committed, nothing left to do) is
*supposed* to end in a terminal state. The tool can't tell these apart — only you know which you
intended. (This is the other reason Step 4 avoids the no-op fallback: a blanket `unchanged_all`
lets every trace extend forever, so the model can never reach — or reveal — such a state.)

**A note on bounding.** `--max-steps` (how deep a run explores) is not a modeling decision — it's
always there. Whether the *model itself* has a bounded state space is: some protocols are
**terminating by construction** (a one-shot commit reaches a final state and stops), and modeling
them that way is correct — reaching a terminal state is the design, not a deadlock. You may also
bound an otherwise-unbounded model deliberately to shrink the state space, but never with a no-op
escape hatch (Step 4) — bound it by modeling the real terminal states, not by a fake step.

Put the spec in `.quint/specs/<system>/`, as [the file layout](../artifacts.md) says.
Tests (`run` definitions) go in a **separate `*_test.qnt` file** that imports the spec — keep
the main module free of test scenarios. Build incrementally: typecheck after every addition,
simulate after every action.

### Step 7 — Self-review, then hand off the spec

Before writing the handoff record, do a quick pass over your own spec against the same bar a
reviewer would apply — catching these now is cheaper than having them bounce back. Most you've
already followed while building; this is the closing check that they all hold together:

- **Guarded actions** — no business logic in an action beyond the guard and assignments; it lives
  in `pure def`s, and the guard is lifted into the action so it's disabled when it can't fire (Step 4).
- Check that each major action has an observation. Report any action the
  sample missed as a gap in coverage.
- **At least one protocol-level invariant** — a real safety property (no two leaders, conservation,
  agreement), not just a type/bounds check; and every invariant references a `var`.
- **`init` assigns every `var`** and every action assigns every `var` (a missing `x' = x` is a
  silent stutter bug); every map is pre-populated (Step 4).
- Check that variants carry their inputs once. Verify that the collection
  preserves every order and duplicate the property depends on.
- Check that the actions work beyond the example schedule. Compare the
  outcome with a requirement independent of the transition code.

If a spec is large or being handed to someone else, run the full audit in `review.md`
(the C1–C6 / R1–R2 checklist with a report) — reach for it when a self-pass isn't enough.

A finished spec needs a short record so the next reader knows its scope and can trust it.
Produce one (as a comment block, a `README.md`, or whatever the flow prefers) covering:

- **What it covers** — which modules/protocols are modelled, which assumptions (`const`
  declarations, with `run`-test checks for the ones that must hold) are encoded, which
  properties are verified.
- **What it does NOT cover** — implementation detail left out on purpose, edge cases excluded
  (and why), properties still to add. This honesty note is what stops the spec from being
  over-trusted.
- **When to update it** — for a spec that grounds an artifact (code, a TLA+ source), update
  the spec and re-verify *before* changing the artifact.

For standalone modeling, discuss suspected errors in the spec with the user
before changing the contract. During bug finding, correct the investigation
model when the source contradicts it. Keep the requirement intact and
[recheck the model](../bug-finding/index.md).

Each build flow adds its own format detail (source-file correspondence for code, a translation
README with recorded `quint run` output for TLA+, a comment block for an interactive build).

---

## Conventions

- `NodeId` / `LocalState` for per-actor state, and `NODES` for the participant set (the `Set[NodeId]`
  the model ranges over); descriptive type names after the protocol (`VoteRequest`, `PrepareMsg`) not
  `Msg1`, `Msg2`.
- Small domains: `N = 3` actors (or `N = 2` for first exploration) and value ranges like
  `0..10` are enough for most safety properties and keep simulation cheap. Use **symbolic IDs**
  (`int` or `str`) for participants.
- Choose collections by [what the property observes](#choose-domain-types).
- Abstract time: when the protocol has a notion of time or progress, model it as an integer
  **round/epoch counter** (`round: int`), not wall-clock time or timer mechanics — a timeout is
  just the round advancing. Exception: model timing explicitly only when the timing bound
  itself is what you're verifying.
- Start with `init`, one action, and its observation. Check one actor before adding the rest.
- Test pure functions in **isolation** in the REPL with hand-built states; that catches logic
  bugs before they get tangled into the state machine.

For everything syntactic — operators, undefined-behavior rules, `basicSpells`, the CLI flags —
consult the [language reference](../language/index.md) rather than reproducing it here.
