import Quint

/-! A `step` that has no clash, `any { take, Issue, Serve }`, where `Issue` has two branches through `take` and
`Serve` calls `Issue`. Its Veil actions keep their names: `take`, `take_0`, `take_1`, `Issue_take_0` and
`Issue_take_1`. -/

quint_module "calledTwice.qnt" (invariants := [small])

/-- info: ✅ No violation (explored 4 states) -/
#guard_msgs in
#model_check interpreted {} {}

#gen_steps

example {th s s'} (h : Step th s s') : True := by
  cases h with
  | take => trivial
  | take_0 => trivial
  | take_1 => trivial
  | Issue_take_0 => trivial
  | Issue_take_1 => trivial

end calledTwice
