import Quint

/-! The SMT encoding of `repeatedStepAction.qnt`, whose `step` is `any { inc, inc }`. It takes the alternatives of
`step` as the Veil module does, and declares the Veil action `inc` once. -/

quint_module "repeatedStepAction.qnt" (invariants := [small]) (smt := true)

#gen_spec

end repeatedStepAction
