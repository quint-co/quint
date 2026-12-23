# Model an implementation

Start with the operation and the requirement under investigation. Record
the source locations that justify each modeling decision.

1. Read the contract, tests, and callers. Identify valid inputs, retries,
   and the effect a caller can observe. Flag any inferred requirement.
2. Follow the operation through its callees. Record the guards, reads,
   writes, and return values. Include errors that change observable state.
3. Identify the actors and how they communicate. Check whether ordering,
   repeated messages, or shared state affect the result.
4. Mark where another actor can intervene. Check lock boundaries, awaits,
   transactions, and callbacks. Combine steps only when the intermediate
   state and possible interleavings cannot affect the property.
5. Choose [domain types](index.md#choose-domain-types) and map each action
   to the corresponding source locations. Record assumptions and omissions.

For example, a worker checks that a request ID is new. It records the ID
when it commits the debit. If the worker releases the lock after the check,
two workers can pass the check for the same ID before either commits.
Model the check and commit as separate actions to test for duplicate debits.
If one lock protects both steps and nothing else can interrupt them,
use one action.

For standalone modeling, confirm inferred choices with the user and get
approval for the type sketch before writing logic. During bug finding,
derive types from the source and record assumptions. Ask only if an
unresolved choice changes the property. Follow project permissions in
both workflows.

Continue with the [modeling guide](index.md). Keep the source locations
with the model so reviewers can check the transitions against the code.
