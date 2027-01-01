// -*- mode: Bluespec; -*-

/// Picks that share a name, for the metadata of `quint verify --backend veil --mbt`. A branch of `init`
/// picks a `nondet` named `initBranch`, and the step picks three named `k`: a string, then an integer
/// whose scope holds a call of an action that picks its own `k`. The only shortest execution to
/// `x == 28` starts at 7 and adds 1 and 20.
module mbt_picks {
  var x: int
  var tag: str

  action initZero = all { x' = 0, tag' = "zero" }
  action initPicked = {
    nondet initBranch = Set(5, 7).oneOf()
    all { x' = initBranch, tag' = "picked" }
  }
  action init = any { initZero, initPicked }

  action addTo(p: int): bool = {
    nondet k = Set(10, 20).oneOf()
    x' = x + p + k
  }
  action step = all {
    {
      nondet k = Set("p", "q").oneOf()
      tag' = k
    },
    {
      nondet k = Set(1, 2).oneOf()
      addTo(k)
    },
  }

  invariant not28 = x != 28
}
