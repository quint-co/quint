// A `step` whose alternative `Issue` calls `take`, which is also an alternative of `step` and has two branches.
module calledBranchingAlternative {
  var x: int
  action init = x' = 0
  action take = if (x < 3) x' = x + 1 else x' = 0
  action Issue = all { x >= 0, take }
  action step = any { take, Issue }
  val small = x <= 3
}
