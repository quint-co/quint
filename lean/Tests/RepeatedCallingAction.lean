import Quint

/-! A `step` that lists twice an action that calls another, `any { Issue, Issue }` with `Issue` calling `take`.
Kept twice, both copies would be the Veil action `Issue_take`. `quint_module` declares one Veil action for it. -/

quint_module "repeatedCallingAction.qnt" (invariants := [small])

/-- info: ✅ No violation (explored 4 states) -/
#guard_msgs in
#model_check interpreted {} {}

end repeatedCallingAction
