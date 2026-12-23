import { Either, left } from '@sweet-monads/either'
import { CompiledStage, compile, parse, typecheck } from '../../src/cliCommands'
import { convertInit } from '../../src/ir/initToPredicate'
import { QuintError } from '../../src/quintError'
import { findTlaplusNameCollisions } from '../../src/tlaplusNames'
import { EmittedTlaplus, emitTlaplus } from '../../src/tla/emitTlaplus'

/**
 * Compile Quint source text as `quint verify` does, with the given command-line arguments.
 *
 * @param path where imports of the text are resolved from
 */
export async function compileText(
  text: string,
  args: object = {},
  path: string = 'mocked_path'
): Promise<CompiledStage> {
  const loaded = {
    stage: 'loading' as const,
    args: { input: path, ...args },
    path,
    sourceCode: new Map([[path, text]]),
  }
  const parsed = await parse(loaded)
  const typechecked = await parsed.asyncChain(typecheck)
  const compiled = await typechecked.asyncChain(compile)
  return compiled.unwrap(({ msg, stage }) => new Error(`${msg}: ${stage.errors.map(e => e.explanation).join('; ')}`))
}

/** Emit TLA+ from a compiled stage, after the preparation that `quint verify` does for its TLC backend */
export function emitCompiled(compiled: CompiledStage): Either<QuintError[], EmittedTlaplus> {
  const withoutRuns = {
    ...compiled.mainModule,
    declarations: compiled.mainModule.declarations.filter(d => d.kind !== 'def' || d.qualifier !== 'run'),
  }
  return convertInit(withoutRuns, compiled.table, compiled.modes).chain(module => {
    const collisions = findTlaplusNameCollisions(module)
    return collisions.length > 0 ? left(collisions) : emitTlaplus(module, compiled.types)
  })
}
