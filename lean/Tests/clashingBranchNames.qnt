// A `step` whose alternatives give one name to two branches without user actions: `a` names its two branches
// `a_0` and `a_1`, and the alternative `a_0` names its one branch `a_0`.
module clashingBranchNames {
  var x: int
  action init = x' = 0
  action a = if (x < 3) x' = x + 1 else x' = 0
  action a_0 = x' = x
  action step = any { a, a_0 }
  val small = x <= 3
}
