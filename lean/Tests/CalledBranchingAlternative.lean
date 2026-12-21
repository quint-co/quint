import Quint

/-! A `step` whose alternative `Issue` calls `take`, which has two branches and is an alternative of `step` too:
`any { take, Issue }`. Both alternatives would name their branches `take_0` and `take_1`, so those of `Issue` are
`Issue_take_0` and `Issue_take_1`. -/

quint_module "calledBranchingAlternative.qnt" (invariants := [small])

/-- info: ✅ No violation (explored 4 states) -/
#guard_msgs in
#model_check interpreted {} {}

#gen_steps

example {th s s'} (h : Step th s s') : True := by
  cases h with
  | take_0 => trivial
  | take_1 => trivial
  | Issue_take_0 => trivial
  | Issue_take_1 => trivial

end calledBranchingAlternative
