import Quint

/-! A `step` whose alternatives call each other in a chain, `any { take, Issue, Serve }` with `Serve` calling
`Issue` and `Issue` calling `take`. The branch of `Issue` is `Issue_take`, which `Serve`'s would be too, so that one
is `Serve_Issue_take`. -/

quint_module "calledAlternativeChain.qnt" (invariants := [small])

/-- info: ✅ No violation (explored 4 states) -/
#guard_msgs in
#model_check interpreted {} {}

#gen_steps

example {th s s'} (h : Step th s s') : True := by
  cases h with
  | take => trivial
  | Issue_take => trivial
  | Serve_Issue_take => trivial

end calledAlternativeChain
