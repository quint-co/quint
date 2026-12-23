## Tests of checkers of the TLA+ checker standard

<!-- !test program
bash -
-->

These tests run `quint verify` with model checkers that implement the TLA+
checker standard, each named by the URL of its repository. They need the
network, since Quint installs a checker from an archive that its manifest
names. The checkers are two forks:

- TLC at https://github.com/bugarela/tlaplus, which needs Java 11 or later.
- Manyan at https://github.com/bugarela/manyan, which has an archive only for
  Linux.

Each test installs into a fresh `QUINT_HOME`, so no test depends on another.

### A missing checker is not installed without consent

<!-- !test in no consent -->
```
for checker in tlaplus manyan; do
  QUINT_HOME=$(mktemp -d) quint verify testFixture/tla/boundedQueue.qnt --main boundedQueueOfTwo \
    --invariant safe --backend https://github.com/bugarela/$checker </dev/null 2>&1 | \
    head -1 | sed 's!not installed: .*!not installed!'
done
```

<!-- !test out no consent -->
```
error: The checker tlc 1.8.0-checker.1 is not installed
error: The checker manyan 0.35.0-checker.1 is not installed
```

### An invariant that holds

Quint installs the checker on the first run, and it finds the checker
installed on the second one.

<!-- !test in invariant holds -->
```
for checker in tlaplus manyan; do
  export QUINT_HOME=$(mktemp -d)
  quint verify testFixture/tla/boundedQueue.qnt --main boundedQueueOfTwo \
    --invariant safe --backend https://github.com/bugarela/$checker --install-backend 2>&1 | \
    grep -E '^\[' | sed -e 's/([0-9]*ms)/(duration)/'
  quint verify testFixture/tla/boundedQueue.qnt --main boundedQueueOfTwo \
    --invariant safe --backend https://github.com/bugarela/$checker </dev/null 2>&1 | \
    grep -E '^\[' | sed -e 's/([0-9]*ms)/(duration)/'
done
```

<!-- !test out invariant holds -->
```
[tlc] Running tlc 1.8.0-checker.1...
[tlc] Explored 77 states and 159 transitions, with a diameter of 8.
[ok] No violation found (duration).
[tlc] Running tlc 1.8.0-checker.1...
[tlc] Explored 77 states and 159 transitions, with a diameter of 8.
[ok] No violation found (duration).
[manyan] Running manyan 0.35.0-checker.1...
[manyan] Explored 77 states and 159 transitions, with a diameter of 8.
[ok] No violation found (duration).
[manyan] Running manyan 0.35.0-checker.1...
[manyan] Explored 77 states and 159 transitions, with a diameter of 8.
[ok] No violation found (duration).
```

### An invariant that is violated

<!-- !test in invariant violated -->
```
for checker in tlaplus manyan; do
  QUINT_HOME=$(mktemp -d) quint verify testFixture/tla/boundedQueue.qnt --main boundedQueueOfTwo \
    --invariant neverFull --backend https://github.com/bugarela/$checker --install-backend 2>&1 | \
    grep -E '^\[State|queue:|^error'
done
```

<!-- !test out invariant violated -->
```
[State 0]
  boundedQueueOfTwo::Q::queue: [],
[State 1]
  boundedQueueOfTwo::Q::queue: ["a"],
[State 2]
  boundedQueueOfTwo::Q::queue: ["a", "a"],
error: found a counterexample: invariant violation
[State 0]
  boundedQueueOfTwo::Q::queue: [],
[State 1]
  boundedQueueOfTwo::Q::queue: ["a"],
[State 2]
  boundedQueueOfTwo::Q::queue: ["a", "a"],
error: found a counterexample: invariant violation
```

### A temporal property that holds

<!-- !test in temporal holds -->
```
for checker in tlaplus manyan; do
  QUINT_HOME=$(mktemp -d) quint verify testFixture/tla/liveness.qnt \
    --temporal reachesThree --backend https://github.com/bugarela/$checker --install-backend 2>&1 | \
    grep -E '^\[ok\]' | sed -e 's/([0-9]*ms)/(duration)/'
done
```

<!-- !test out temporal holds -->
```
[ok] No violation found (duration).
[ok] No violation found (duration).
```

### A temporal property that is violated

The counterexample is a lasso: its last state steps back to an earlier one.

<!-- !test in temporal violated -->
```
for checker in tlaplus manyan; do
  QUINT_HOME=$(mktemp -d) quint verify testFixture/tla/liveness.qnt \
    --temporal reachesThreeUnfairly --backend https://github.com/bugarela/$checker --install-backend 2>&1 | \
    grep -E '^\[State|^The last state|^error'
done
```

<!-- !test out temporal violated -->
```
[State 0] { n: 0 }
[State 1] { n: 1 }
[State 2] { n: 2 }
The last state steps back to [State 2], and the execution repeats from there forever.
error: found a counterexample: temporal violation
[State 0] { n: 0 }
[State 1] { n: 1 }
[State 2] { n: 2 }
The last state steps back to [State 2], and the execution repeats from there forever.
error: found a counterexample: temporal violation
```
