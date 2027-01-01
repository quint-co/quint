// Spec for testing `apalache::generate`, which only Apalache interprets
module tlcGenerate {
  var x: int
  action init = x' = 0
  action step = x' = x
  action generateStep = {
    nondet s: Set[int] = apalache::generate(3)
    x' = s.size()
  }
  val inv = x == 0
}
