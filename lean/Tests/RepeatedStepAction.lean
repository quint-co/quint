import Quint

/-! A `step` that lists an action twice, `any { inc, inc }`. The repeated alternative adds no step, and
`quint_module` declares the Veil action `inc` once. -/

quint_module "repeatedStepAction.qnt" (invariants := [small])

/-- info: ✅ No violation (explored 4 states) -/
#guard_msgs in
#model_check interpreted {} {}

end repeatedStepAction
