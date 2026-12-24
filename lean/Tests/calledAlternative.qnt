// A `step` whose alternative `Issue` calls `take`, which is also an alternative of `step`.
module calledAlternative {
  var x: int
  action init = x' = 0
  action take = x' = (x + 1) % 4
  action Issue = all { x >= 0, take }
  action step = any { take, Issue }
  val small = x <= 3
}
