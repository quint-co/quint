// A `step` that lists twice an action that calls another, whose Veil action is named after the call.
module repeatedCallingAction {
  var x: int
  action init = x' = 0
  action take = x' = (x + 1) % 4
  action Issue = all { x >= 0, take }
  action step = any { Issue, Issue }
  val small = x <= 3
}
