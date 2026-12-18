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
import { QuintModule } from './ir/quintIr'
import { LookupDefinition } from './names/base'
import { postprocessTlaplus } from './tlaplusPostprocessing'
import { TypeScheme } from './types/base'

/*
 * The projection below drops every field that Apalache's Quint decoder (`QuintOutput` and `QuintLookupTableEntry`
 * in `tla-io/src/main/scala/at/forsyte/apalache/io/quint/QuintIR.scala`) does not read, and that decoder fails on a
 * missing field. It reads the same fields from v0.44.0 to v0.62.4. When `DEFAULT_APALACHE_VERSION_TAG` changes,
 * check that the new version reads no other field of the stage or of a lookup table entry.
 */

/**
 * Subset of `LookupDefinition` read by Apalache's `QuintLookupTableEntry`.
 * Apalache does not deserialize definition bodies, annotations, or provenance.
 */
export interface ApalacheLookupEntry {
  kind: LookupDefinition['kind']
  id: bigint
  name: string
}

/**
 * Minimal stage view consumed by Apalache's `QuintOutput` decoder,
 * which reads only `stage`, `modules`, `types`, and `table`.
 */
export interface ApalacheOutputStage {
  stage: stage
  modules: QuintModule[]
  types: Map<bigint, TypeScheme>
  table: Map<bigint, ApalacheLookupEntry>
}

/**
 * Build a post-preparation transport view containing only the metadata Apalache reads:
 * - `table`: every entry, projected to `{ kind, id, name }`;
 * - `types`: unchanged;
 * - omits `effects` and other stage fields unread by `QuintOutput`.
 *
 * Does not mutate `stage`. Must run after `convertInit`, which reads full lookup bodies and modes from the
 * compiler stage.
 */
export function projectStageForApalache(stage: ProcedureStage): ApalacheOutputStage {
  const table = new Map<bigint, ApalacheLookupEntry>()
  for (const [id, def] of stage.table ?? []) {
    table.set(id, { kind: def.kind, id: def.id, name: def.name })
  }

  return {
    stage: stage.stage,
    modules: stage.modules ?? [],
    types: stage.types ?? new Map(),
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
