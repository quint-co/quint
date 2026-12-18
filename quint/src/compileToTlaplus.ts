/* ----------------------------------------------------------------------------------
 * Copyright 2024 Informal Systems
 * Licensed under the Apache License, Version 2.0.
 * See LICENSE in the project root for license information.
 * --------------------------------------------------------------------------------- */

/**
 * Use apalache to convert quint parse data into TLA+
 *
 * @author Shon Feder, Informal Systems, 2024
 * @author Igor Konnov, konnov.phd, 2024
 *
 * @module
 */

import { ApalacheResult, ServerEndpoint, connect, stringForApalache } from './apalache'
import { ProcedureStage, stage } from './cliCommands'
import { jsonStringOfOutputStage } from './cliReporting'
import { IRVisitor, walkModule } from './ir/IRVisitor'
import { QuintModule } from './ir/quintIr'
import { LookupDefinition } from './names/base'
import { postprocessTlaplus } from './tlaplusPostprocessing'
import { TypeScheme } from './types/base'

/**
 * The version of Apalache whose Quint decoder `projectStageForApalache` was checked against.
 *
 * The projection drops every field that Apalache's decoder (`QuintOutput` and `QuintLookupTableEntry` in
 * `tla-io/src/main/scala/at/forsyte/apalache/io/quint/QuintIR.scala`) does not read, and that decoder fails on a
 * missing field. It has read the same fields from v0.44.0 to v0.62.4, so `--apalache-version` may name any of them.
 * Before changing `DEFAULT_APALACHE_VERSION_TAG`, check that the new version reads no other field of the stage or
 * of a lookup table entry, extend the projection if it does, and then update this constant: a test compares the two.
 */
export const APALACHE_PROJECTION_CHECKED_VERSION = '0.62.4'

/**
 * Subset of `LookupDefinition` read by Apalache's `QuintLookupTableEntry`
 * (see `APALACHE_PROJECTION_CHECKED_VERSION`). Apalache does not deserialize definition bodies, annotations, or
 * provenance.
 */
export interface ApalacheLookupEntry {
  kind: LookupDefinition['kind']
  id: bigint
  name: string
}

/**
 * Minimal stage view consumed by Apalache's `QuintOutput` decoder (see `APALACHE_PROJECTION_CHECKED_VERSION`),
 * which reads only `stage`, `modules`, `types`, and `table`.
 */
export interface ApalacheOutputStage {
  stage: stage
  modules: QuintModule[]
  types: Map<bigint, TypeScheme>
  table: Map<bigint, ApalacheLookupEntry>
}

/**
 * Collect every IR node ID occurring in the final emitted module tree, including nested definitions,
 * expressions, lambdas, formal parameters, instance override parameters, and optional type IDs.
 *
 * Literal values (e.g. `QuintInt.value`) are not IR IDs and are never collected.
 */
export function collectModuleIrIds(modules: readonly QuintModule[]): Set<bigint> {
  const ids = new Set<bigint>()
  const visitor: IRVisitor = {
    enterModule(mod) {
      ids.add(mod.id)
    },
    enterDecl(decl) {
      ids.add(decl.id)
    },
    enterDef(def) {
      ids.add(def.id)
    },
    enterExpr(expr) {
      ids.add(expr.id)
    },
    enterLambda(expr) {
      // `IRVisitor` walks parameter type annotations but has no callback for parameter IDs themselves.
      for (const param of expr.params) {
        ids.add(param.id)
      }
    },
    enterInstance(decl) {
      for (const [param] of decl.overrides) {
        ids.add(param.id)
      }
    },
    enterType(type) {
      if (type.id !== undefined) {
        ids.add(type.id)
      }
    },
  }

  for (const mod of modules) {
    walkModule(visitor, mod)
  }
  return ids
}

/**
 * Build a post-preparation transport view containing only the metadata Apalache reads
 * (see `APALACHE_PROJECTION_CHECKED_VERSION`):
 * - `table`: entries keyed by module IR IDs `S`, projected to `{ kind, id, name }`;
 * - `types`: complete existing `TypeScheme`s keyed by `S` union every retained table target's `.id`;
 * - omits `effects` and other stage fields unread by `QuintOutput`.
 *
 * Does not mutate `stage` or synthesize entries that were absent from `stage.table` / `stage.types`.
 * Must run after `convertInit`, which reads full lookup bodies and modes from the compiler stage.
 */
export function projectStageForApalache(stage: ProcedureStage): ApalacheOutputStage {
  const modules = stage.modules ?? []
  const moduleIds = collectModuleIrIds(modules)
  const table = new Map<bigint, ApalacheLookupEntry>()
  const typeIds = new Set<bigint>(moduleIds)

  if (stage.table) {
    for (const [id, def] of stage.table) {
      if (moduleIds.has(id)) {
        table.set(id, { kind: def.kind, id: def.id, name: def.name })
        typeIds.add(def.id)
      }
    }
  }

  const types = new Map<bigint, TypeScheme>()
  if (stage.types) {
    for (const [id, scheme] of stage.types) {
      if (typeIds.has(id)) {
        types.set(id, scheme)
      }
    }
  }

  return {
    stage: stage.stage,
    modules,
    types,
    table,
  }
}

/**
 * Serialize the projected Apalache transport payload for a post-preparation stage,
 * or explain that it is too large to be sent to Apalache.
 */
export function apalacheSpecJson(stage: ProcedureStage): ApalacheResult<string> {
  return stringForApalache(() => jsonStringOfOutputStage(projectStageForApalache(stage)))
}

/**
 * Get apalache to convert quint parse data into TLA+
 *
 * @param serverEndpoint
 *   a server endpoint
 *
 * @param apalacheVersion
 *  the version of Apalache to use if there is no active server connection
 *
 * @param stage the flattened, analyzed, TLA-prepared stage (post `removeRuns` and `convertInit`)
 *
 * @returns right(tlaString) if parsing succeeds, or left(err) explaining the failure
 */
export async function compileToTlaplus(
  serverEndpoint: ServerEndpoint,
  apalacheVersion: string,
  stage: ProcedureStage,
  verbosityLevel: number
): Promise<ApalacheResult<string>> {
  const spec = apalacheSpecJson(stage)
  if (spec.isLeft()) {
    return spec
  }
  const config = {
    source: {
      kind: 'string',
      format: 'qnt',
      content: spec.value,
    },
  }
  const connectionResult = await connect(serverEndpoint, apalacheVersion, verbosityLevel)
  const tlaResult = await connectionResult.asyncChain(conn => conn.tla(config))
  return tlaResult.map(postprocessTlaplus)
}
