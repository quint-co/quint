#!/usr/bin/env node

/**
 * Command-line interface for quint.
 *
 * See the description at:
 * https://github.com/informalsystems/quint/blob/main/doc/quint.md
 *
 * @author Igor Konnov, Gabriela Moreira, Shon Feder, Informal Systems, 2021-2023
 * @author Igor Konnov, konnov.phd, 2024
 */

import os from 'os'
import yargs from 'yargs'

import {
  CLIProcedure,
  compile,
  docs,
  load,
  outputCompilationTarget,
  outputResult,
  parse,
  runRepl,
  runSimulator,
  runTests,
  typecheck,
  verifySpec,
} from './cliCommands'

import { verbosity } from './verbosity'

import { version } from './version'
import { DEFAULT_APALACHE_VERSION_TAG, parseServerEndpoint } from './apalache'
import { propertyFlagErrors } from './cliHelpers'
import { veilCmd } from './veilCommand'

const defaultOpts = (yargs: any) =>
  yargs.option('out', {
    desc: 'output file (suppresses all console output)',
    type: 'string',
  })

// Arguments used by routines that pass thru the `compile` stage
const compileOpts = (yargs: any) =>
  defaultOpts(yargs)
    .option('main', {
      desc: 'name of the main module (by default, computed from filename)',
      type: 'string',
    })
    .option('init', {
      desc: 'name of the initializer action',
      type: 'string',
    })
    .option('step', {
      desc: 'name of the step action',
      type: 'string',
    })
    .option('invariant', {
      desc: 'the invariants to check, separated by commas, instead of the invariant definitions of the main module',
      type: 'string',
    })
    .option('temporal', {
      desc: 'the temporal properties to check, separated by commas',
      type: 'string',
    })

// Options that turn off the main module's `invariant` definitions, and that look for observations. They are
// declared right after `--invariants`, so that `--help` lists the property options together.
const propertyOptions = {
  'no-invariant': {
    desc: 'check no invariants, including the invariant definitions of the main module',
    type: 'boolean',
    default: false,
  },
  observation: {
    desc: 'observation to look for: a definition name or an expression. The command stops at the first trace that reaches one, and fails if none is reached. Can be given several times',
    type: 'array',
    // One value per flag, so that `--observation obs spec.qnt` leaves the input file alone
    nargs: 1,
    default: [],
  },
}

// Chain async CLIProcedures
//
// This saves us having to manually thread the result argument like
//
// `prevCmd.then(prevResult => prevResult.asyncChain(nextCmd))`
//
// Instead writing:
//
// `prevCmd.then(chainCmd(nextCmd))`
function chainCmd<S, T>(
  nextCmd: (data: S) => Promise<CLIProcedure<T>>
): (prev: CLIProcedure<S>) => Promise<CLIProcedure<T>> {
  return (prevResult: CLIProcedure<S>) => prevResult.asyncChain(nextCmd)
}

// construct parsing commands with yargs
const parseCmd = {
  command: 'parse <input>',
  desc: 'parse a Quint specification',
  builder: (yargs: any) =>
    defaultOpts(yargs).option('source-map', {
      desc: 'name of the source map',
      type: 'string',
    }),
  handler: (args: any) => load(args).then(chainCmd(parse)).then(outputResult),
}

// construct typecheck commands with yargs
const typecheckCmd = {
  command: 'typecheck <input>',
  desc: 'check types and effects of a Quint specification',
  builder: defaultOpts,
  handler: (args: any) => load(args).then(chainCmd(parse)).then(chainCmd(typecheck)).then(outputResult),
}

// construct the compile subcommand
const compileCmd = {
  command: 'compile <input>',
  desc: 'compile a Quint specification into the target, the output is written to stdout',
  builder: (yargs: any) =>
    compileOpts(yargs)
      .option('target', {
        desc: `the compilation target.`,
        type: 'string',
        choices: ['tlaplus', 'json'],
        default: 'json',
      })
      .option('flatten', {
        desc: 'Whether or not to flatten the modules into one. Use --flatten=false to disable',
        type: 'boolean',
        default: true,
      })
      .option('verbosity', {
        desc: 'control how much output is produced (0 to 5)',
        type: 'number',
        default: verbosity.defaultLevel,
      })
      .option('apalache-version', {
        desc: 'The version of Apalache to use, if no running server is found (using this option may result in incompatibility)',
        type: 'string',
        default: DEFAULT_APALACHE_VERSION_TAG,
      })
      .option('server-endpoint', {
        desc: 'Apalache server endpoint hostname:port',
        type: 'string',
        default: 'localhost:8822',
      })
      .coerce('server-endpoint', (arg: string) => {
        const errorOrEndpoint = parseServerEndpoint(arg)
        if (errorOrEndpoint.isLeft()) {
          throw new Error(errorOrEndpoint.value)
        } else {
          return errorOrEndpoint.value
        }
      }),
  handler: (args: any) =>
    load(args)
      .then(chainCmd(parse))
      .then(chainCmd(typecheck))
      .then(chainCmd(compile))
      .then(chainCmd(outputCompilationTarget))
      .then(outputResult),
}

// construct repl commands with yargs
const replCmd = {
  command: ['repl [commands..]', '*'],
  desc: 'Run an interactive Read-Evaluate-Print-Loop. Optionally, takes one or more commands to execute upon entering the REPL.',
  builder: (yargs: any) =>
    yargs
      .option('require', {
        desc: 'filename[::module]. Preload the file and, optionally, import the module',
        alias: 'r',
        type: 'string',
      })
      .option('quiet', {
        desc: 'Disable banners and prompts, to simplify scripting (alias for --verbosity=0)',
        alias: 'q',
        type: 'boolean',
        default: false,
      })
      .option('verbosity', {
        desc: 'control how much output is produced (0 to 5)',
        type: 'number',
        default: verbosity.defaultLevel,
      })
      .option('seed', {
        desc: 'random seed to use for non-deterministic choice',
        type: 'string',
      })
      .coerce('seed', coerceSeed)
      .option('backend', {
        desc: 'the backend to use for evaluation',
        type: 'string',
        choices: ['typescript', 'rust'],
        default: 'rust',
      }),
  handler: runRepl,
}

// construct test commands with yargs
const testCmd = {
  command: 'test <input>',
  desc: 'Run tests against a Quint specification',
  builder: (yargs: any) =>
    defaultOpts(yargs)
      .option('main', {
        desc: 'name of the main module (by default, computed from filename)',
        type: 'string',
      })
      .option('out-itf', {
        desc: 'write a trace for every test, e.g., out_{test}_{seq}.itf.json where {test} is the name of a test, and {seq} is the test sequence number',
        type: 'string',
      })
      // Hidden alias for `--out-itf`
      .option('output', {
        type: 'string',
      })
      .hide('output')
      .option('max-samples', {
        desc: 'the maximum number of successful runs to try for every randomized test (default: 1 when --seed is set, 10000 otherwise)',
        type: 'number',
      })
      .option('seed', {
        desc: 'random seed to use for non-deterministic choice',
        type: 'string',
      })
      .coerce('seed', coerceSeed)
      .option('verbosity', {
        desc: 'control how much output is produced (0 to 5)',
        type: 'number',
        default: verbosity.defaultLevel,
      })
      // Timeouts are postponed for:
      // https://github.com/informalsystems/quint/issues/633
      //
      //      .option('timeout', {
      //        desc: 'timeout in seconds',
      //        type: 'number',
      //      })
      .option('match', {
        desc: 'a string or regex that selects names to use as tests (default: names ending with "Test")',
        type: 'string',
      })
      .option('backend', {
        desc: 'the backend to use for tests',
        type: 'string',
        choices: ['typescript', 'rust'],
        default: 'rust',
      }),
  handler: (args: any) => {
    if (args.output != null) {
      args.outItf = args['out-itf'] = args.output
      delete args.output
    }
    load(args).then(chainCmd(parse)).then(chainCmd(typecheck)).then(chainCmd(runTests)).then(outputResult)
  },
}

// construct run commands with yargs
const runCmd = {
  command: 'run <input>',
  desc: 'Simulate a Quint specification and (optionally) check invariants',
  builder: (yargs: any) =>
    defaultOpts(yargs)
      .option('main', {
        desc: 'name of the main module (by default, computed from filename)',
        type: 'string',
      })
      .option('out-itf', {
        desc: 'output the trace in the Informal Trace Format to file, e.g., out_{seq}.itf.json where {seq} is the trace sequence number',
        type: 'string',
      })
      .option('max-samples', {
        desc: 'the maximum number of runs to attempt before giving up (default: 1 if --seed is supplied, 10000 otherwise)',
        type: 'number',
      })
      .option('n-traces', {
        desc: 'how many traces to generate (only affects output to out-itf)',
        type: 'number',
        default: 1,
      })
      .option('max-steps', {
        desc: 'the maximum on the number of steps in every trace',
        type: 'number',
        default: 20,
      })
      .option('n-threads', {
        desc: 'the number of threads to use when running simulations with the `rust` backend',
        type: 'number',
        default: os.cpus().length,
      })
      .option('init', {
        desc: 'name of the initializer action',
        type: 'string',
        default: 'init',
      })
      .option('step', {
        desc: 'name of the step action',
        type: 'string',
        default: 'step',
      })
      .option('invariants', {
        desc: 'space separated list of invariants to check (definition names), instead of the invariant definitions of the main module. All invariants are combined with AND and checked together, with detailed reporting of which ones were violated',
        type: 'array',
        default: [],
      })
      .option('invariant', {
        desc: 'invariant to check, instead of the invariant definitions of the main module: a definition name or an expression. Can be used together with --invariants',
        type: 'string',
      })
      .options(propertyOptions)
      .option('witnesses', {
        desc: 'space separated list of expressions to report on (counting for how many traces each one is true)',
        type: 'array',
        default: [],
        deprecated: 'declare observation definitions, or use --observation',
      })
      .option('hide', {
        desc: 'space separated list of variable names to hide from the terminal output (does not affect ITF output)',
        type: 'array',
        default: [],
      })
      .option('seed', {
        desc: 'random seed to use for non-deterministic choice',
        type: 'string',
      })
      .coerce('seed', coerceSeed)
      .option('verbosity', {
        desc: 'control how much output is produced (0 to 5)',
        type: 'number',
        default: verbosity.defaultLevel,
      })
      .option('mbt', {
        desc: '(experimental) whether to produce metadata to be used by model-based testing',
        type: 'boolean',
        default: false,
      })
      .option('backend', {
        desc: 'the backend to use for simulation',
        type: 'string',
        choices: ['typescript', 'rust'],
        default: 'rust',
      }),
  // Timeouts are postponed for:
  // https://github.com/informalsystems/quint/issues/633
  //
  //      .option('timeout', {
  //        desc: 'timeout in seconds',
  //        type: 'number',
  //      })
  handler: (args: any) => {
    load(args).then(chainCmd(parse)).then(chainCmd(typecheck)).then(chainCmd(runSimulator)).then(outputResult)
  },
}

// construct verify commands with yargs
const verifyCmd = {
  command: 'verify <input>',
  desc: `Verify a Quint specification via Apalache`,
  builder: (yargs: any) =>
    compileOpts(yargs)
      .option('init', { default: 'init' })
      .option('step', { default: 'step' })
      .option('invariants', {
        desc: 'space separated list of invariants to check (definition names), instead of the invariant definitions of the main module. All invariants are combined with AND and checked together, with detailed reporting of which ones were violated',
        type: 'array',
        default: [],
      })
      .options(propertyOptions)
      .option('search-observations', {
        desc: 'once the invariants hold, search for each observation definition of the main module, with up to one more model checker run per observation',
        type: 'boolean',
        default: false,
      })
      .option('inductive-invariant', {
        desc: 'inductive invariant to check. Can be used together with ordinary invariants.',
        type: 'string',
      })
      .option('proofs', {
        desc: "with --backend veil, a Lean file whose theorem <property>_holds proves 'holds% <property>' for each of --invariants, that it holds in every reachable state, and 'holds_temporal% <property>' for each of --temporal, that every behavior satisfies it, for every value of the constants. A proof counts only on Lean's standard axioms. The file names each of these properties in its quint_module, and it may import the other Lean files of its folder",
        type: 'string',
      })
      .option('trust-smt', {
        desc: "with --proofs, also count a proof that rests on answers of the SMT solver that Lean's kernel does not check, which Veil gives unless the proof sets veil.smt.trust to false. A sorry, admit or stop written in a file of the proof still does not count",
        type: 'boolean',
        default: false,
      })
      .option('synthesize-invariant', {
        desc: "with --backend veil, search with Veil's invariant synthesizer (#updr) for invariants that make the given invariant inductive, together with the invariants of --invariants, for every value of the constants. What it finds is printed as Veil writes it, and counts only when Veil certifies it with a theorem that Lean's kernel checks on Lean's standard axioms",
        type: 'string',
      })
      .option('symbolic', {
        desc: "with --backend veil, check the invariants with Veil's SMT solver in every execution of up to --max-steps steps, for every value of the constants. A counterexample is printed as Veil writes it. The solver tends to give up past about 10 steps",
        type: 'boolean',
        default: false,
      })
      .option('out-itf', {
        desc: 'output the trace in the Informal Trace Format to file, e.g., out.itf.json (suppresses all console output)',
        type: 'string',
      })
      .option('mbt', {
        desc: '(experimental) with --backend veil, whether to produce metadata to be used by model-based testing',
        type: 'boolean',
        default: false,
      })
      .option('max-steps', {
        desc: 'the maximum number of steps in every trace',
        type: 'number',
        default: 10,
      })
      .option('random-transitions', {
        desc: 'choose transitions at random (= use symbolic simulation)',
        type: 'boolean',
        default: false,
      })
      .option('apalache-config', {
        desc: 'path to an additional Apalache configuration file (in JSON)',
        type: 'string',
      })
      .option('verbosity', {
        desc: 'control how much output is produced (0 to 5)',
        type: 'number',
      })
      .option('apalache-version', {
        desc: 'The version of Apalache to use, if no running server is found (using this option may result in incompatibility)',
        type: 'string',
        default: DEFAULT_APALACHE_VERSION_TAG,
      })
      .option('server-endpoint', {
        desc: 'Apalache server endpoint hostname:port',
        type: 'string',
        default: 'localhost:8822',
      })
      .option('backend', {
        desc: "the backend to use for verification: 'apalache', 'tlc', 'veil', or a model checker that implements the TLA+ checker standard, named by the URL of its repository, the URL of its manifest, or the folder it is installed in. 'veil' runs Veil's compiled model checker, which it downloads and builds on first use and which checks invariants on every core, and proves an --inductive-invariant with Veil's SMT backend",
        type: 'string',
        default: 'apalache',
      })
      .option('backend-version', {
        desc: 'with --backend <repository URL>, the tag of the repository to take the checker from, instead of its default branch',
        type: 'string',
      })
      .option('install-backend', {
        desc: 'with --backend <URL>, download and install the checker when it is missing, without asking. Needed when there is no terminal to ask on',
        type: 'boolean',
        default: false,
      })
      .option('backend-option', {
        desc: "with a --backend of the TLA+ checker standard, an option of that checker as <name>=<value>, for an option that the checker's manifest declares. Can be given several times",
        type: 'string',
        array: true,
      })
      .option('tlc-config', {
        desc: 'path to a TLC configuration file (in JSON)',
        type: 'string',
      })
      .option('state-constraints', {
        desc: 'space separated list of state constraint definition names of the main module (veil backend only). States failing the constraints are neither counted, checked against the invariants, nor explored further.',
        type: 'array',
        default: [],
      })
      .coerce('server-endpoint', (arg: string) => {
        const errorOrEndpoint = parseServerEndpoint(arg)
        if (errorOrEndpoint.isLeft()) {
          throw new Error(errorOrEndpoint.value)
        } else {
          return errorOrEndpoint.value
        }
      }),
  // Timeouts are postponed for:
  // https://github.com/informalsystems/quint/issues/633
  //
  //      .option('timeout', {
  //        desc: 'timeout in seconds',
  //        type: 'number',
  //      })
  handler: (args: any) => {
    if (args.verbosity === undefined) {
      args.verbosity = args.backend === 'tlc' ? 3 : verbosity.defaultLevel
    }
    load(args)
      .then(chainCmd(parse))
      .then(chainCmd(typecheck))
      .then(chainCmd(compile))
      .then(chainCmd(verifySpec))
      .then(outputResult)
  },
}

// construct documenting commands with yargs
const docsCmd = {
  command: 'docs <input>',
  desc: 'produces documentation from docstrings in a Quint specification',
  builder: defaultOpts,
  handler: (args: any) => load(args).then(chainCmd(docs)).then(outputResult),
}

// Perform parser input validation.
const validate = (argv: any, opts: any) => {
  // yargs parses `--invariant x --no-invariant` as a repeated `--invariant`, so these errors are reported first
  const propertyErrors = propertyFlagErrors(argv)
  if (propertyErrors.length > 0) {
    throw new Error(propertyErrors.join('\n'))
  }
  // Validate that only array options can be specified more than once.
  for (const key in argv) {
    if (key == 'commands' && (argv['_'][0] || 'repl') === 'repl') {
      // Skip checking repl's positional arguments for both `quint ...` and
      // `quint repl ...` commands. Note that `opts` don't have enough information
      // on positional arguments, thus making this special case necessary.
      continue
    }
    // Yargs stores each option under its kebab-case name (e.g. "state-constraints") and under a camelCase alias
    // (e.g. "stateConstraints"), which `opts.array` does not list. The kebab-case entry is checked instead.
    if (key !== '_' && !/[A-Z]/.test(key) && !opts.array.includes(key) && Array.isArray(argv[key])) {
      throw new Error(`--${key} can not be specified more than once`)
    }
  }
  // Apply the effective default for --max-samples (for run and test commands).
  if ((argv['_'][0] === 'run' || argv['_'][0] === 'test') && argv['max-samples'] === undefined) {
    argv['max-samples'] = argv.maxSamples = argv.seed !== undefined ? 1 : 10000
  }
  // Validate that --n-traces is not greater than --max-samples.
  if (argv['n-traces'] !== undefined && argv['max-samples'] !== undefined) {
    if (argv['n-traces'] > argv['max-samples']) {
      throw new Error(`--n-traces (${argv['n-traces']}) cannot be greater than --max-samples (${argv['max-samples']}).`)
    }
  }
  return true
}

// An unknown word after `--observation a` is most likely a second observation, which the flag does not take
function observationListHint(msg: string): string {
  const unknown = msg.match(/^Unknown arguments?: (.*)$/)?.[1].split(', ') ?? []
  const args = process.argv.slice(2)
  const isObservation = (arg: string) => arg === '--observation' || arg.startsWith('--observation=')
  const afterObservation = unknown.some(u => args.indexOf(u) > 0 && args.slice(0, args.indexOf(u)).some(isObservation))
  return afterObservation ? '\nGive --observation once per observation, as in --observation a --observation b' : ''
}

function coerceSeed(seedText: string | string[]): BigInt | string[] {
  if (Array.isArray(seedText)) {
    // --seed was given more than once. Leave it as is, so `validate` reports
    // that, instead of failing to parse the values joined together.
    return seedText
  }
  // since yargs does not has a type for big integers,
  // we do it with a fallback
  try {
    return BigInt(seedText)
  } catch (SyntaxError) {
    throw new Error(`--seed must be a big integer, found: ${seedText}`)
  }
}

async function main() {
  // parse the command-line arguments and execute the handlers
  await yargs(process.argv.slice(2))
    .showHelpOnFail(false)
    .command(parseCmd)
    .command(typecheckCmd)
    .command(compileCmd)
    .command(replCmd)
    .command(runCmd)
    .command(testCmd)
    .command(verifyCmd)
    .command(docsCmd)
    .command(veilCmd)
    .demandCommand(1)
    .check(validate)
    .fail((msg: string | null | undefined, err: Error | undefined) => {
      // yargs passes no message for an error that a command handler rejects with, whose stack is worth keeping
      if (msg === null || msg === undefined) {
        console.error(err)
      } else {
        console.error(msg + observationListHint(msg))
      }
      process.exit(1)
    })
    .version(version)
    .strict()
    .parse()
}

main()
