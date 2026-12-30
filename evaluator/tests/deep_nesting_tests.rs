//! Tests that the `quint_evaluator` binary accepts deeply nested expressions.

use serde_json::Value;
use std::io::Write;
use std::process::{Command, Stdio};

/// About as deep as the `quint` CLI itself can go.
const DEPTH: usize = 1000;

/// A table where `init` sets `x` to 0, and `x` is the variable behind the names 2 and 4.
const TABLE: &str = r#"{
    "2": {"kind": "var", "name": "x", "typeAnnotation": {"id": 9, "kind": "int"}, "id": 1, "depth": 0},
    "4": {"kind": "var", "name": "x", "typeAnnotation": {"id": 9, "kind": "int"}, "id": 1, "depth": 0}
}"#;

const INIT: &str = r#"{"id": 3, "kind": "app", "opcode": "assign", "args": [
    {"id": 2, "kind": "name", "name": "x"}, {"id": 5, "kind": "int", "value": 0}
]}"#;

/// The expression `0 + 1 + ... + 1`, with `DEPTH` nested additions.
fn deep_sum() -> String {
    let mut expr = r#"{"id": 10, "kind": "int", "value": 0}"#.to_string();
    for i in 0..DEPTH {
        let (app_id, one_id) = (100 + 2 * i, 101 + 2 * i);
        expr = format!(
            r#"{{"id": {app_id}, "kind": "app", "opcode": "iadd", "args": [{expr}, {{"id": {one_id}, "kind": "int", "value": 1}}]}}"#
        );
    }
    expr
}

/// Runs a command of the evaluator on lines of input, and returns the last JSON it prints.
fn run_evaluator(command: &str, inputs: &[String]) -> Value {
    let mut process = Command::new(env!("CARGO_BIN_EXE_quint_evaluator"))
        .arg(command)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stdin = process.stdin.take().unwrap();
    for input in inputs {
        writeln!(stdin, "{}", input.replace('\n', " ")).unwrap();
    }
    drop(stdin);

    let output = process.wait_with_output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let stdout = String::from_utf8(output.stdout).unwrap();
    serde_json::from_str(stdout.lines().last().unwrap()).unwrap()
}

fn simulate_deep_step(nthreads: usize) {
    let sum = deep_sum();
    let step = format!(
        r#"{{"id": 6, "kind": "app", "opcode": "assign", "args": [{{"id": 4, "kind": "name", "name": "x"}}, {sum}]}}"#
    );
    let input = format!(
        r#"{{"parsed": {{"modules": [], "table": {TABLE}, "main": "m", "init": {INIT}, "step": {step}, "invariants": [], "observations": []}},
            "source": "", "nruns": {nthreads}, "nsteps": 1, "ntraces": 1, "nthreads": {nthreads}, "verbosity": 0}}"#
    );

    let output = run_evaluator("simulate-from-stdin", &[input]);

    assert_eq!(output["status"], "ok", "{output}");
    let last_state = &output["bestTraces"][0]["states"]["states"][1];
    assert_eq!(last_state["x"]["#bigint"], DEPTH.to_string(), "{output}");
}

#[test]
fn simulates_a_deeply_nested_step() {
    simulate_deep_step(1);
}

#[test]
fn simulates_a_deeply_nested_step_in_parallel() {
    simulate_deep_step(2);
}

/// Runs a test that starts with `INIT`, followed by `.then(action)` for each of the actions.
fn run_then_chain(actions: impl IntoIterator<Item = String>) -> Value {
    let mut run = INIT.to_string();
    for (i, action) in actions.into_iter().enumerate() {
        let id = 100 + i;
        run = format!(
            r#"{{"id": {id}, "kind": "app", "opcode": "then", "args": [{run}, {action}]}}"#
        );
    }
    let input = format!(
        r#"{{"name": "deep", "test_def": {{"id": 7, "kind": "def", "name": "deep", "qualifier": "run", "expr": {run}, "depth": 0}},
            "table": {TABLE}, "max_samples": 1}}"#
    );
    run_evaluator("test-from-stdin", &[input])
}

#[test]
fn runs_a_deeply_nested_test() {
    let output = run_then_chain((0..DEPTH).map(|_| INIT.to_string()));

    assert_eq!(output["status"], "passed", "{output}");
}

#[test]
fn reports_which_action_failed_in_a_deeply_nested_test() {
    let false_id = 8;
    let output = run_then_chain((0..DEPTH).map(|i| {
        if i == DEPTH / 2 {
            format!(r#"{{"id": {false_id}, "kind": "bool", "value": false}}"#)
        } else {
            INIT.to_string()
        }
    }));

    assert_eq!(output["status"], "failed", "{output}");
    let error = &output["errors"][0];
    assert_eq!(error["code"], "QNT513", "{output}");
    assert_eq!(error["#trace"][0], false_id, "{output}");
}

#[test]
fn evaluates_a_deeply_nested_expression_in_the_repl() {
    let initialize = r#"{"cmd": "Initialize", "table": {}}"#.to_string();
    let evaluate = format!(r#"{{"cmd": "Evaluate", "expr": {}}}"#, deep_sum());

    let output = run_evaluator("repl-from-stdin", &[initialize, evaluate]);

    assert_eq!(output["response"], "EvaluationResult", "{output}");
    assert_eq!(output["ok"]["#bigint"], DEPTH.to_string(), "{output}");
}

#[test]
fn evaluates_a_deeply_nested_expression_at_a_state() {
    let input = format!(
        r##"{{"table": {TABLE}, "state": {{"#meta": {{"index": 0}}, "x": {{"#bigint": "0"}}}}, "exprs": [{}]}}"##,
        deep_sum()
    );

    let output = run_evaluator("evaluate-at-state-from-stdin", &[input]);

    let value = &output["results"][0]["value"];
    assert_eq!(value["#bigint"], DEPTH.to_string(), "{output}");
}
