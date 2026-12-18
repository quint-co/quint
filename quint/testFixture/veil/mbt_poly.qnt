// -*- mode: Bluespec; -*-

/// A `nondet` of a polymorphic action, which `quint verify --backend veil --mbt` refuses: each call of
/// `touch` picks a value of another type, and the Veil backend reads a pick at the type that Quint
/// infers for its `nondet`.
module mbt_poly {
  var x: int

  action init = x' = 0
  action touch(v) = {
    nondet w = Set(v).oneOf()
    x' = x + 1
  }
  action step = any { touch(1), touch("s") }

  invariant belowTwo = x < 2
}
