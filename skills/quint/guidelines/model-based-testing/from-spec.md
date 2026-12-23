# Connect an existing spec to the implementation

Identify the behavior the spec requires from the implementation.
Choose the smallest component that lets you test that behavior.
Check that the model and the implementation can start in equivalent
states. Reuse the spec directly when its actions and expected effects
match the contract.

For each action, identify the API call or external event, its inputs,
and the point when the driver can observe the result. Compare only
observable effects. If several outcomes are legal, check the allowed
outcomes unless the driver can force the model's exact choice.

Keep events that affect the result, even when they occur outside the API.
The [Emerald example](https://quint.sh/posts/quint_connect_emerald) shows
how a restart can form part of a reproducible failure. Record any event
the driver cannot force.

## Preserve a confirmed bug

Keep the [investigation](../bug-finding/index.md) model and reproduction
intact. Copy the reduced model into `.quint/specs/<system>/`, as
[the file layout](../artifacts.md) says. Carry the reduced schedule into a
separate `<system>_test.qnt` beside it. Derive
the expected effect from the confirmed requirement. For example, if two requests
with the same ID caused two debits, keep both requests and expect one debit.
Check that the test still exercises the order that triggered the bug.
