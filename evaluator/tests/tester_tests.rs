use quint_evaluator::tester::{TestCase, TestStatus};
use quint_evaluator::{helpers, progress, Verbosity};
use std::error::Error;
use std::path::Path;

/// Helper to parse a test definition from a Quint file
fn parse_test_from_path(file_path: &Path, test_name: &str) -> Result<TestCase, Box<dyn Error>> {
    let source_path = if file_path.is_absolute() {
        file_path.to_path_buf()
    } else {
        Path::new(env!("CARGO_MANIFEST_DIR")).join(file_path)
    };

    // Use helpers to compile the file
    let output = helpers::parse(&std::fs::read_to_string(source_path)?, None)?;

    // Find the test definition
    let test_op_def = output.find_definition_by_name(test_name)?;
    let test_def = output
        .table
        .get(&test_op_def.id)
        .ok_or("Test definition not found in lookup table")?
        .clone();

    Ok(TestCase {
        name: test_name.to_string(),
        test_def,
        table: output.table,
    })
}

#[test]
fn passing_test_ok() {
    let file_path = Path::new("fixtures/runs.qnt");
    let test_case = parse_test_from_path(file_path, "passingTest").unwrap();

    let result = test_case.execute(Some(0), 1, progress::no_report(), Verbosity::default());

    // Test passed - no errors
    assert_eq!(result.errors.len(), 0);
    assert_eq!(result.seed, 0);
    assert!(result.nsamples > 0);
}

#[test]
fn failing_test_returns_qnt511() {
    let file_path = Path::new("fixtures/runs.qnt");
    let test_case = parse_test_from_path(file_path, "failingTest").unwrap();

    let result = test_case.execute(Some(0), 1, progress::no_report(), Verbosity::default());

    // Test failed with QNT511 (test returned false)
    assert_eq!(result.errors.len(), 1);
    assert_eq!(result.errors[0].code, "QNT511");
    assert!(result.errors[0].message.contains("returned false"));
    // Error trace should point to the test definition
    assert!(!result.errors[0].trace.is_empty());
    assert_eq!(result.errors[0].trace[0], test_case.test_def.id());
    assert_eq!(result.seed, 0);
}

#[test]
fn non_boolean_test_is_ignored() {
    let file_path = Path::new("fixtures/runs.qnt");
    let test_case = parse_test_from_path(file_path, "ignoredTest").unwrap();

    let result = test_case.execute(Some(0), 1, progress::no_report(), Verbosity::default());

    assert!(matches!(result.status, TestStatus::Ignored));
    assert_eq!(result.errors.len(), 0);
    assert_eq!(result.seed, 0);
    assert!(result.nsamples > 0);
}

#[test]
fn failing_assert_returns_qnt508() {
    let file_path = Path::new("fixtures/runs.qnt");
    let test_case = parse_test_from_path(file_path, "failingAssertTest").unwrap();

    let result = test_case.execute(Some(0), 1, progress::no_report(), Verbosity::default());

    // Test failed with QNT508 (assertion failed)
    assert_eq!(result.errors.len(), 1);
    assert_eq!(result.errors[0].code, "QNT508");
    assert!(result.errors[0].message.contains("Assertion failed"));
    // Error trace should be set (automatic wrapping adds it)
    assert!(!result.errors[0].trace.is_empty());
}

#[test]
fn failing_expect_action_returns_qnt508() {
    let file_path = Path::new("fixtures/runs.qnt");
    let test_case = parse_test_from_path(file_path, "failingExpectActionTest").unwrap();

    let result = test_case.execute(Some(0), 1, progress::no_report(), Verbosity::default());

    // Test failed with QNT508
    assert_eq!(result.errors.len(), 1);
    assert_eq!(result.errors[0].code, "QNT508");
    // Could be either "Cannot continue" or "does not hold" depending on which part fails
    assert!(!result.errors[0].trace.is_empty());
}

#[test]
fn failing_sample_seed_reproduces_failure_in_one_sample() {
    let file_path = Path::new("fixtures/runs.qnt");
    let test_case = parse_test_from_path(file_path, "sometimesFailsTest").unwrap();

    // Find a starting seed for which the failure is not on the first sample.
    let result = (0..1000)
        .map(|s| test_case.execute(Some(s), 100, progress::no_report(), Verbosity::default()))
        .find(|r| !r.errors.is_empty() && r.nsamples > 1)
        .expect("expected a failure after the first sample");

    assert_eq!(
        result.traces[0].seed, result.seed,
        "trace seed differs from the reported seed"
    );

    // Re-running from the reported seed must fail on the first sample.
    let rerun = test_case.execute(
        Some(result.seed),
        1,
        progress::no_report(),
        Verbosity::default(),
    );
    assert_eq!(rerun.errors.len(), 1);
    assert_eq!(rerun.errors[0].code, "QNT508");
    assert_eq!(rerun.nsamples, 1);
    assert_eq!(rerun.seed, result.seed);
}

#[test]
fn state_does_not_leak_between_samples() {
    let file_path = Path::new("fixtures/runs.qnt");
    let test_case = parse_test_from_path(file_path, "readsUninitializedVarTest").unwrap();

    // Seed 1 assigns a value to `x` in the first sample, and subsequent samples
    // can never fail if there is a state leak. When state is reset between each
    // sample, we should expect a 50% failure rate.
    let result = test_case.execute(Some(1), 10, progress::no_report(), Verbosity::default());

    assert!(
        result.nsamples > 1,
        "the first sample failed, so the leak was not exercised"
    );
    assert!(
        result.nsamples < 10,
        "no sample failed, so x leaked from a previous sample"
    );
    assert_eq!(result.errors.len(), 1, "x leaked from a previous sample");
    assert_eq!(result.errors[0].code, "QNT502");
    assert_eq!(result.errors[0].message, "Variable x not set");
}
