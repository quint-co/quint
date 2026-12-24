import Quint

-- Two branches of `step` that run through no user action and get the same name are refused by name.
/-- error: quint_module: a step that gives two of its branches the Veil action name a_0 is not supported -/
#guard_msgs in
quint_module "clashingBranchNames.qnt" (invariants := [small])
end clashingBranchNames
