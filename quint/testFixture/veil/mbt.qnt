// -*- mode: Bluespec; -*-

/// A counter modulo 4 that starts at 0 or 1, then adds 1 or 2 or resets, for the metadata of
/// `quint verify --backend veil --mbt`. The only shortest execution to `n == 3` starts at 1 and adds 2.
module mbt {
  var n: int
  var last: str

  action initZero = all { n' = 0, last' = "zero" }
  action initOne = all { n' = 1, last' = "one" }
  action init = any { initZero, initOne }

  action add(k: int): bool = all { n' = (n + k) % 4, last' = "add" }
  action reset = all { n' = 0, last' = "reset" }
  action step = any {
    {
      nondet k = Set(1, 2).oneOf()
      add(k)
    },
    reset,
  }

  invariant belowThree = n < 3
}
