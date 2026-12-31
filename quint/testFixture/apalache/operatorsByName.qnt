// Spec for testing operators passed by name
module operatorsByName {
  var x: int

  pure def add(a: int, b: int): int = a + b
  pure def sumWith(op: (int, int) => int): int = Set(1, 2).fold(0, op)
  pure def has(e, s) = s.contains(e)
  pure def apply(op, a, b) = op(a, b)

  action init = x' = Set(1, 2).fold(0, add)
  action step = x' = x

  val folds = and {
    x == 3,
    [1, 2].foldl(0, add) == 3,
    Set(1, 2).fold(0, iadd) == 3,
    sumWith(add) == 3,
  }
  val twoTypes = apply(has, 1, Set(1)) and apply(has, "a", Set("a"))
  val builtin = apply(iadd, x, 1) == 4
}

// An operator parameter passed on by name. An Apalache 0.62.4 server that has handled a few requests
// fails to type check this module if a lambda replaces `op` in `forward`.
module operatorParameterByName {
  var x: int

  pure def apply(op, a, b) = op(a, b)
  pure def forward(op, a, b) = apply(op, a, b)

  action init = x' = 3
  action step = x' = x

  val forwarded = forward((a, b) => a.union(b), Set(x), Set(2)) == Set(2, 3)
}
