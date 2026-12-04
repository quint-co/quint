// Spec for testing names that become the same TLA+ identifier:
// `a::x` and `a_x` are both printed as `a_x`
module counter {
  var x: int
  action init = x' = 0
  action step = x' = x + 1
}

module tlcNameCollision {
  import counter as a
  var a_x: int
  action init = all { a::init, a_x' = 0 }
  action step = all { a::step, a_x' = a_x + 2 }
  val inv = a::x < 3
}
