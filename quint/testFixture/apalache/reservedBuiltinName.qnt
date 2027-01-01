// A user definition with the name that `quint verify` gives its Quint definition of `foldr` (#1568)
module reservedBuiltinName {
  var x: int

  pure def q::foldr(l: List[int]): int = 0

  action init = x' = 0

  action step = x' = x

  val inv = [1].foldr(q::foldr([]), (e, acc) => e + acc) == 1
}
