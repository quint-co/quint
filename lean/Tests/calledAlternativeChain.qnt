// A `step` whose alternatives call each other in a chain: `Serve` calls `Issue`, which calls `take`.
module calledAlternativeChain {
  var x: int
  action init = x' = 0
  action take = x' = (x + 1) % 4
  action Issue = all { x >= 0, take }
  action Serve = all { x <= 3, Issue }
  action step = any { take, Issue, Serve }
  val small = x <= 3
}
