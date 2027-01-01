// -*- mode: Bluespec; -*-

/// Scopes for the metadata of `quint verify --backend veil --mbt`: an `any` in the scope of a `nondet v`,
/// whose second alternative enters no action and picks a `nondet` named like the action `advance`, and an
/// action that bumps two instances of one module, each picking its own `d`. The only shortest execution to
/// the state that `inv` rules out jumps by 4 + 10, advances by 4 + 1, then bumps `a` by 2 and `b` by 20.
module tally {
  const Step: int
  var c: int

  action start = c' = 0
  action bump = {
    nondet d = Set(Step, 2 * Step).oneOf()
    c' = (c + d) % 32
  }
}

module mbt_scopes {
  import tally(Step = 1) as a
  import tally(Step = 10) as b
  var x: int

  action init = all { a::start, b::start, x' = 0 }

  action advance(v: int): bool = {
    nondet w = Set(1, 2).oneOf()
    all { x' = (x + v + w) % 32, a::c' = a::c, b::c' = b::c }
  }
  action advanceOrJump = {
    nondet v = Set(0, 4).oneOf()
    any {
      advance(v),
      {
        nondet advance = Set(10, 20).oneOf()
        all { x == 0, x' = x + v + advance, a::c' = a::c, b::c' = b::c }
      },
    }
  }
  action bumpBoth = all { x > 14, a::bump, b::bump, x' = x }
  action step = any { advanceOrJump, bumpBoth }

  invariant inv = not(x == 19 and a::c == 2 and b::c == 20)
}
