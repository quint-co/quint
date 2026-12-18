// Names that Veil's own binders would capture: `x_conc` is what Veil names the stored value of the state
// variable `x` around an assertion, and a temporal property's obligation binds `e` and `i`.
module veilBinders {
  var x: int
  pure val x_conc = 3
  def atMost(x_conc: int): bool = x <= x_conc
  // Escaped, `x_conc` and `x_conc_` stay two names: were they one, `differ(0, 1)` would be false.
  def differ(x_conc: int, x_conc_: int): bool = x_conc != x_conc_
  action init = x' = 0
  action step = any {
    all { x < x_conc, x' = x + 1 },
    all { x >= x_conc, x' = x },
  }
  val inv = atMost(x_conc) and differ(0, 1)
  temporal e = always(x <= x_conc)
  temporal i = eventually(x == x_conc)
}
