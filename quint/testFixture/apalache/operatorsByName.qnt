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
