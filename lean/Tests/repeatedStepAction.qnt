// A `step` that lists the same action twice. It takes the same steps as `any { inc }`.
module repeatedStepAction {
  var x: int
  action init = x' = 0
  action inc = x' = (x + 1) % 4
  action step = any { inc, inc }
  val small = x <= 3
}
