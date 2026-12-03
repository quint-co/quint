# Quint Evaluator

A Quint evaluator written in Rust. It is the default backend of `quint run`,
`quint test` and `quint repl`; the TypeScript evaluator remains available with
`--backend=typescript`.

Evaluation is done by compiling Quint expressions and definitions into Rust closures, which can be evaluated to yield the expression's result.

See [Developing the Evaluator](../CONTRIBUTING.md#developing-the-evaluator) for
how to build it and have the Quint CLI use a local build.
