import Quint

/-! A `step` whose alternative `Issue` calls `take`, which is also an alternative of `step`: `any { take, Issue }`.
The branch of `Issue` would be named after the call, `take`, as the alternative `take` is, so it is `Issue_take`. -/

quint_module "calledAlternative.qnt" (invariants := [small])

/-- info: ✅ No violation (explored 4 states) -/
#guard_msgs in
#model_check interpreted {} {}

#gen_steps

example {th s s'} (h : Step th s s') : True := by
  cases h with
  | take => trivial
  | Issue_take => trivial

end calledAlternative
