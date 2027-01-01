import Quint

/-! Quint names that Veil's binders would capture. Around an assertion, a ghost definition or a temporal property,
Veil binds the stored value of the state field `x` as `x_conc`, so `quint_module` escapes a Quint name ending in
`_conc`. `holds_temporal% p` binds `th`, `e` and `i` around `p`, so it reads `p` by its full name. -/

quint_module "veilBinders.qnt" (invariants := [inv]) (temporalProps := [e, i])

/-- info: ✅ No violation (explored 4 states) -/
#guard_msgs in
#model_check interpreted {} {}

example : Prop := holds_temporal% e
example : Prop := holds_temporal% i

end veilBinders
