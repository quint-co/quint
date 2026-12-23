// -*- mode: Bluespec; -*-
// A counter that goes from 0 to 3 and back, with temporal properties that hold and that do not.
// The tests of the TLA+ emitter compare its verdicts with known ones.
module liveness {
  var n: int

  action init = n' = 0
  action increase = all { n < 3, n' = n + 1 }
  action restart = all { n == 3, n' = 0 }
  action step = any { increase, restart, n' = n }

  temporal fair = weakFair(increase, n) and weakFair(restart, n)

  // These hold
  temporal reachesThree = fair implies always(eventually(n == 3))
  temporal keepsChanging = fair implies always(eventually(step.mustChange(n)))
  temporal oneLeadsToTwo = strongFair(increase, n) implies (n == 1).leadsTo(n == 2)
  temporal stepsOrStutters = always(step.orKeep(n)) and always(enabled(increase) iff n < 3)

  // These do not hold
  temporal reachesThreeUnfairly = always(eventually(n == 3))
  temporal staysSmall = fair implies always(n < 3)
  temporal neverRestarts = always(increase.orKeep(n))
}
