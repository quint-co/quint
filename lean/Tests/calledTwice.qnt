// A `step` that `quint_module` translates without a clash, and whose names must not change: `Issue` has two
// branches through `take` (`take_0`, `take_1`), and `Serve` calls `Issue` (`Issue_take_0`, `Issue_take_1`).
module calledTwice {
  var x: int
  action init = x' = 0
  action take = x' = (x + 1) % 4
  action Issue = any { all { x >= 2, take }, all { x < 2, take } }
  action Serve = all { x != 3, Issue }
  action step = any { take, Issue, Serve }
  val small = x <= 3
}
