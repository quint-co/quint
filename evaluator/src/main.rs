//! The CLI has two main commands:
//!  1. `run`: Runs the simulation on a file with specified parameters,
//!     to be used for development and tests.
//!  2. `simulate-from-stdin`: Reads input from standard input (STDIN) and
//!     simulates based on that input, used in the integration with the `quint` typescript tool.

use std::fs::{self, File};
use std::io::{self, BufWriter};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;

use argh::FromArgs;
use eyre::bail;
use quint_evaluator::evaluator::evaluate_at_state;
use quint_evaluator::ir::{LookupDefinition, LookupTable, QuintError, QuintEx};
use quint_evaluator::progress;
use quint_evaluator::simulator::{
    ParsedQuint, SimulationConfig, SimulationError, SimulationResult, StoppingObservations,
    TraceStatistics,
};
use quint_evaluator::tester::{TestCase, TestResult, TestStatus};
use quint_evaluator::trace_quality::{insert_sorted_by_quality, TraceQuality};
use quint_evaluator::Verbosity;
use quint_evaluator::{helpers, log, nesting};
use serde::{Deserialize, Serialize};

#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

#[derive(FromArgs)]
#[argh(description = "Quint simulator")]
struct TopLevel {
    #[argh(subcommand)]
    command: Command,
}

#[derive(FromArgs)]
#[argh(subcommand)]
enum Command {
    Run(RunArgs),
    SimulateFromStdin(SimulateQuintArgs),
    TestFromStdin(TestQuintArgs),
    ReplFromStdin(ReplFromStdinArgs),
    EvaluateAtStateFromStdin(EvaluateAtStateArgs),
}

/// Run simulation with command-line arguments
#[derive(FromArgs)]
#[argh(subcommand, name = "run")]
struct RunArgs {
    /// the file to read
    #[argh(positional)]
    file: PathBuf,

    /// name of the initializer action (default: "init")
    #[argh(option, default = "\"init\".to_string()")]
    init: String,

    /// name of the step action (default: "step")
    #[argh(option, default = "\"step\".to_string()")]
    step: String,

    /// name of the invariant to check
    #[argh(option)]
    inv: Option<String>,

    /// name of the main module to check (default: computed from filename)
    #[argh(option)]
    main: Option<String>,

    /// the maximum on the number of steps in every trace (default: 10)
    #[argh(option, default = "10")]
    max_steps: usize,

    /// the maximum number of runs to attempt before giving up (default: 1 if
    /// --seed is supplied, 10000 otherwise)
    #[argh(option)]
    max_samples: Option<usize>,

    /// how many traces to generate (only affects output to out-itf) (default: 1)
    #[argh(option, default = "1")]
    n_traces: usize,

    /// random seed for reproducibility
    #[argh(option)]
    seed: Option<u64>,

    /// whether to produce metadata to be used by model-based testing (default: false)
    #[argh(switch)]
    mbt: bool,
}

/// Run simulation with input from STDIN
#[derive(FromArgs)]
#[argh(subcommand, name = "simulate-from-stdin")]
struct SimulateQuintArgs {}

/// Run test with input from STDIN
#[derive(FromArgs)]
#[argh(subcommand, name = "test-from-stdin")]
struct TestQuintArgs {}

/// Run REPL evaluator with input from STDIN
#[derive(FromArgs)]
#[argh(subcommand, name = "repl-from-stdin")]
struct ReplFromStdinArgs {}

/// Evaluate expressions at a given state from STDIN
#[derive(FromArgs)]
#[argh(subcommand, name = "evaluate-at-state-from-stdin")]
struct EvaluateAtStateArgs {}

/// Data expected on STDIN for simulation
#[derive(Deserialize)]
struct SimulateInput {
    parsed: ParsedQuint,
    source: String,
    nruns: usize,
    nsteps: usize,
    ntraces: usize,
    #[serde(default)]
    nthreads: usize,
    /// Optional seed for reproducibility. If provided, the simulation will use this seed.
    #[serde(default)]
    seed: Option<u64>,
    #[serde(default)]
    mbt: bool,
    verbosity: Verbosity,
    /// Indices of the observations whose first trace ends the simulation
    #[serde(default)]
    stopping_observations: Vec<usize>,
}

#[derive(Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum SimulationStatus {
    #[serde(rename = "ok")]
    Success,
    Violation,
    /// A stopping observation ended the simulation
    Observed,
    Error,
}

/// Data to be written to STDOUT after simulation
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SimOutput {
    status: SimulationStatus,
    errors: Vec<QuintError>,
    best_traces: Vec<SimulationTrace>,
    trace_statistics: TraceStatistics,
    observing_traces: Vec<usize>,
    /// When `status` is `observed`, the stopping observations its trace reaches
    stopped_by_observations: Vec<usize>,
    samples: usize,
    violated_invariants: Vec<usize>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SimulationTrace {
    seed: usize,
    states: itf::Trace<itf::Value>,
    result: bool,
    #[serde(skip)]
    has_diagnostics: bool,
}

impl TraceQuality for SimulationTrace {
    fn is_violation(&self) -> bool {
        !self.result
    }

    fn has_diagnostics(&self) -> bool {
        self.has_diagnostics
    }

    fn trace_length(&self) -> usize {
        self.states.states.len()
    }
}

/// Data expected on STDIN for test execution
#[derive(Deserialize)]
struct TestInput {
    name: String,
    test_def: LookupDefinition,
    table: LookupTable,
    #[serde(default)]
    seed: Option<u64>,
    max_samples: usize,
    #[serde(default)]
    verbosity: Verbosity,
}

/// Data expected on STDIN for evaluate-at-state
#[derive(Deserialize)]
struct EvaluateAtStateInput {
    state: itf::State<itf::Value>,
    table: LookupTable,
    exprs: Vec<QuintEx>,
}

/// Data to be written to STDOUT after evaluate-at-state
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EvaluateAtStateOutput {
    results: Vec<EvaluateResult>,
}

#[derive(Serialize)]
#[serde(untagged)]
enum EvaluateResult {
    Ok { value: itf::Value },
    Err { error: QuintError },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TestTrace {
    seed: usize,
    states: itf::Trace<itf::Value>,
    result: bool,
}

/// Data to be written to STDOUT after test execution
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TestOutput {
    name: String,
    status: TestStatus,
    errors: Vec<QuintError>,
    seed: u64,
    nsamples: usize,
    traces: Vec<TestTrace>,
}

/// The CLI has two main commands: 1. `run`: Runs the simulation on a file with
/// specified parameters, to be used for development and tests. 2.
/// `simulate-from-stdin`: Reads input from standard input (STDIN) and simulates
/// based on that input, used in the integration with the `quint` typescript tool.
fn main() -> eyre::Result<()> {
    let top_level: TopLevel = argh::from_env();

    let thread = nesting::thread_builder("evaluator").spawn(|| run_command(top_level.command))?;
    thread
        .join()
        .unwrap_or_else(|panic| std::panic::resume_unwind(panic))
}

fn run_command(command: Command) -> eyre::Result<()> {
    match command {
        Command::Run(args) => run_simulation(args),
        Command::SimulateFromStdin(_) => simulate_from_stdin(),
        Command::TestFromStdin(_) => test_from_stdin(),
        Command::ReplFromStdin(_) => repl_from_stdin(),
        Command::EvaluateAtStateFromStdin(_) => evaluate_at_state_from_stdin(),
    }
}

/// Runs the REPL evaluator, reading commands from stdin and writing responses to stdout
fn repl_from_stdin() -> eyre::Result<()> {
    log::set_json(true);
    quint_evaluator::repl::run_repl_from_stdin()?;
    Ok(())
}

/// Utility to run the simulation with command-line arguments. Not meant to be
/// user-facing, but quite useful for development and testing. This calls the
/// `quint` typescript binary to parse the provided file (expects `quint` to be
/// installed and in the PATH).
fn run_simulation(args: RunArgs) -> eyre::Result<()> {
    log::set_json(false);

    if !fs::exists(&args.file)? {
        bail!("File not found: {}", args.file.display());
    }

    let max_samples = args
        .max_samples
        .unwrap_or_else(|| default_max_samples(args.seed));
    if args.n_traces > max_samples {
        bail!(
            "--n-traces ({}) cannot be greater than --max-samples ({max_samples}).",
            args.n_traces
        );
    }

    log!("Parsing", "Parsing file: {}", args.file.display());
    let parsed = helpers::parse_from_path(
        &args.file,
        args.init.as_str(),
        args.step.as_str(),
        args.inv.as_deref(),
        args.main.as_deref(),
    )
    .unwrap();

    let start = Instant::now();
    log!("Simulation", "Starting simulation");
    let config = SimulationConfig {
        steps: args.max_steps,
        samples: max_samples,
        n_traces: args.n_traces,
        seed: args.seed,
        store_metadata: args.mbt,
        verbosity: Verbosity::default(),
        stopping_observations: Default::default(),
    };
    let result = parsed.simulate(config, progress::no_report());

    let elapsed = start.elapsed();

    match result {
        Ok(result) => {
            log!("Result", "{}", result.result);
            for (i, trace) in result.best_traces.into_iter().enumerate() {
                let itf_trace = trace.to_itf(args.file.display().to_string());
                let filename = format!("out_{i}.itf.json");
                let file = File::create(filename.clone())?;
                let writer = BufWriter::new(file);
                serde_json::to_writer(writer, &itf_trace)?;
                log!("Trace", "{filename}")
            }
        }
        Err(e) => log!("Error", "Simulation failed: {e}"),
    }

    log!("Elapsed", "{elapsed:.2?}");
    Ok(())
}

/// The default for `--max-samples`, as in the `quint` CLI: a single sample
/// when a seed is given, so that the run repeats the sample with that seed.
fn default_max_samples(seed: Option<u64>) -> usize {
    match seed {
        Some(_) => 1,
        None => 10_000,
    }
}

/// Reads input from standard input (STDIN), parses it, and performs a simulation based on the parsed input.
/// The result of the simulation is then printed in JSON format to standard output (STDOUT).
fn simulate_from_stdin() -> eyre::Result<()> {
    log::set_json(true);

    // Read input from STDIN
    let SimulateInput {
        source,
        parsed,
        nsteps,
        nruns,
        ntraces,
        nthreads,
        seed,
        mbt,
        verbosity,
        stopping_observations,
        ..
    } = nesting::from_reader(io::stdin())?;

    let source = Arc::new(source);

    // When a seed is provided, we use single-threaded execution for reproducibility
    let config = SimulationConfig {
        steps: nsteps,
        samples: nruns,
        n_traces: ntraces,
        seed,
        store_metadata: mbt,
        verbosity,
        stopping_observations: StoppingObservations {
            indices: stopping_observations,
            ..Default::default()
        },
    };
    let outcome = if nthreads > 1 && seed.is_none() {
        simulate_in_parallel(source, parsed, config, nthreads)
    } else {
        let reporter = progress::json_std_err_report(nruns);
        let result = parsed.simulate(config, reporter);
        to_sim_output(source, result)
    };

    // Serialize the outcome to JSON and print it to STDOUT
    serde_json::to_writer(io::stdout(), &outcome)?;

    Ok(())
}

/// Reads input from standard input (STDIN), parses it, and executes a test based on the parsed input.
/// The result of the test is then printed in JSON format to standard output (STDOUT).
fn test_from_stdin() -> eyre::Result<()> {
    log::set_json(true);

    // Read all input from STDIN
    let TestInput {
        name,
        test_def,
        table,
        seed,
        max_samples,
        verbosity,
    } = nesting::from_reader(io::stdin())?;

    // Create test case and execute with progress reporting
    let test_case = TestCase {
        test_def,
        table,
        name,
    };
    let reporter = progress::json_std_err_report(max_samples);
    let result = test_case.execute(seed, max_samples, reporter, verbosity);
    let output = to_test_output(result);
    serde_json::to_writer(io::stdout(), &output)?;

    Ok(())
}

/// Reads input from standard input (STDIN), evaluates expressions at a given state,
/// and writes the results to standard output (STDOUT).
fn evaluate_at_state_from_stdin() -> eyre::Result<()> {
    log::set_json(true);

    // Read input from STDIN
    let EvaluateAtStateInput {
        table,
        state,
        exprs,
    } = nesting::from_reader(io::stdin())?;

    let eval_results = evaluate_at_state(state.value, &table, &exprs);

    // Convert results to output format
    let results: Vec<EvaluateResult> = eval_results
        .into_iter()
        .map(|res| match res {
            Ok(value) => EvaluateResult::Ok {
                value: value.to_itf(),
            },
            Err(error) => EvaluateResult::Err { error },
        })
        .collect();

    let output = EvaluateAtStateOutput { results };

    // Serialize the output to JSON and print it to STDOUT
    serde_json::to_writer(io::stdout(), &output)?;

    Ok(())
}

/// Run simulation in parallel. It splits the `nruns` across `nthreads`. It
/// returns the outcome of the first non-successful thread, or the last
/// successful if all succeeded.
fn simulate_in_parallel(
    source: Arc<String>,
    parsed: ParsedQuint,
    config: SimulationConfig,
    mut nthreads: usize,
) -> SimOutput {
    let SimulationConfig {
        steps: nsteps,
        samples: nruns,
        n_traces: ntraces,
        seed: _,
        store_metadata: mbt,
        verbosity,
        stopping_observations,
    } = config;
    assert!(nthreads > 1, "nthreads must be > 1");
    nthreads = nthreads.min(nruns); //avoid spawning threads with no work
    let mut threads = Vec::with_capacity(nthreads);
    let (out_tx, out_rx) = std::sync::mpsc::channel();
    let reporter_thread = progress::spawn_reporter_thread(nruns);

    for i in 0..nthreads {
        // FIXME: it should be possible to share the `ParsedQuint` across
        // threads since it's immutable after the parsing phase. However, its
        // internals use data structures that are thread-local. We'll clone the
        // whole `ParsedQuint` here for now.
        let parsed = parsed.clone();

        // In the case of a non-exact split, the first thread executes the
        // remainder because it'll probably have the most CPU time available
        // since it starts before the other threads.
        let nruns = if i == 0 {
            (nruns / nthreads) + (nruns % nthreads)
        } else {
            nruns / nthreads
        };
        let per_thread_ntraces = if i == 0 {
            (ntraces / nthreads) + (ntraces % nthreads)
        } else {
            ntraces / nthreads
        };

        let reporter = Arc::clone(&reporter_thread.reporter);
        let source = Arc::clone(&source);
        // Shares the stop flag: the first thread to reach a stopping observation stops the others
        let stopping_observations = stopping_observations.clone();
        let out_tx = out_tx.clone();

        let thread = nesting::thread_builder(format!("simulator-thread-{i}"))
            .spawn(move || {
                let config = SimulationConfig {
                    steps: nsteps,
                    samples: nruns,
                    n_traces: per_thread_ntraces,
                    seed: None,
                    store_metadata: mbt,
                    verbosity,
                    stopping_observations,
                };
                let result = parsed.simulate(config, reporter);
                let outcome = to_sim_output(source, result);
                let _ = out_tx.send(outcome);
            })
            .expect("failed to spawn simulator thread");

        threads.push(thread);
    }

    let mut samples = 0;
    let mut aggregated_observations = vec![];
    let mut merged_best_traces: Vec<SimulationTrace> = Vec::new();
    let mut last_trace_statistics;
    let mut final_status = SimulationStatus::Success;
    let mut final_errors: Vec<QuintError> = Vec::new();
    // The traces and stopping observations of the first thread a stopping observation ended
    let mut observed: Option<(Vec<SimulationTrace>, Vec<usize>)> = None;

    loop {
        let outcome = out_rx.recv().expect("closed channel");
        samples += outcome.samples;
        last_trace_statistics = outcome.trace_statistics;

        // Accumulate observation counts from all threads
        if aggregated_observations.is_empty() {
            aggregated_observations = outcome.observing_traces;
        } else {
            for (agg, count) in aggregated_observations
                .iter_mut()
                .zip(&outcome.observing_traces)
            {
                *agg += count;
            }
        }

        let mut best_traces = outcome.best_traces;
        // Escalate status: Error > Violation > Observed > Success
        match outcome.status {
            SimulationStatus::Error => {
                final_status = SimulationStatus::Error;
                final_errors = outcome.errors;
            }
            SimulationStatus::Violation if final_status != SimulationStatus::Error => {
                final_status = SimulationStatus::Violation;
            }
            SimulationStatus::Observed if final_status == SimulationStatus::Success => {
                final_status = SimulationStatus::Observed;
                observed = Some((
                    std::mem::take(&mut best_traces),
                    outcome.stopped_by_observations,
                ));
            }
            _ => {}
        }

        // Merge best_traces using the same quality criteria as the threads
        for trace in best_traces {
            insert_sorted_by_quality(&mut merged_best_traces, trace, ntraces, verbosity);
        }

        nthreads -= 1;
        if nthreads == 0 || final_status == SimulationStatus::Error {
            break;
        }
    }

    let (best_traces, stopped_by_observations) = match observed {
        Some(observed) if final_status == SimulationStatus::Observed => observed,
        _ => (merged_best_traces, vec![]),
    };
    SimOutput {
        status: final_status,
        errors: final_errors,
        best_traces,
        trace_statistics: last_trace_statistics,
        observing_traces: aggregated_observations,
        stopped_by_observations,
        samples,
        violated_invariants: vec![],
    }
}

/// Converts the result of a test execution into a `TestOutput` struct.
///
/// The traces are converted to the ITF.
fn to_test_output(result: TestResult) -> TestOutput {
    let traces = result
        .traces
        .into_iter()
        .map(|t| TestTrace {
            result: !t.violation,
            seed: t.seed as usize,
            states: t.to_itf(result.name.clone()),
        })
        .collect();

    TestOutput {
        name: result.name,
        status: result.status,
        errors: result.errors,
        seed: result.seed,
        nsamples: result.nsamples,
        traces,
    }
}

/// Converts the result of a simulation into a `SimOutput` struct.
///
/// The status is determined based on whether the simulation result indicates success, violation, or error.
/// Errors are collected into a vector if any are present.
/// Best traces are converted to the intermediate trace format (ITF).
fn to_sim_output(
    source: Arc<String>,
    result: Result<SimulationResult, SimulationError>,
) -> SimOutput {
    match result {
        Ok(result) => {
            let SimulationResult {
                result,
                best_traces,
                trace_statistics,
                observing_traces,
                samples,
                violated_invariants,
                stopped_by_observations,
            } = result;

            SimOutput {
                samples,
                trace_statistics,
                observing_traces,
                violated_invariants,
                status: if !result {
                    SimulationStatus::Violation
                } else if stopped_by_observations.is_empty() {
                    SimulationStatus::Success
                } else {
                    SimulationStatus::Observed
                },
                stopped_by_observations,
                best_traces: best_traces
                    .into_iter()
                    .map(|t| SimulationTrace {
                        seed: t.seed as usize,
                        has_diagnostics: t.has_diagnostics(),
                        result: !t.violation,
                        states: t.to_itf(source.to_string()),
                    })
                    .collect(),
                errors: vec![],
            }
        }
        Err(error) => {
            let SimulationError {
                seed,
                trace,
                error,
                pending_diagnostics,
            } = error;
            let has_diagnostics = trace.has_diagnostics() || !pending_diagnostics.is_empty();
            SimOutput {
                samples: 0,
                status: SimulationStatus::Error,
                trace_statistics: TraceStatistics::default(),
                errors: vec![error],
                best_traces: vec![SimulationTrace {
                    seed: seed as usize,
                    has_diagnostics,
                    result: false,
                    states: trace
                        .to_itf_with_pending_diagnostics(source.to_string(), pending_diagnostics),
                }],
                observing_traces: vec![],
                stopped_by_observations: vec![],
                violated_invariants: vec![],
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_max_samples_depends_on_seed() {
        assert_eq!(default_max_samples(Some(42)), 1);
        assert_eq!(default_max_samples(None), 10_000);
    }
}
