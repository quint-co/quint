/* ----------------------------------------------------------------------------------
 * Copyright 2026 Informal Systems
 * Licensed under the Apache License, Version 2.0.
 * See LICENSE in the project root for license information.
 * --------------------------------------------------------------------------------- */

/**
 * The TLA+ Community Modules that emitted TLA+ extends, downloaded at a pinned commit.
 *
 * @module
 */

import { Either, right } from '@sweet-monads/either'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { communityModulesDir } from '../config'
import { downloadAndUnpack } from '../download'
import type { TlaModuleFile } from './emitTlaplus'

// The checksum and `communityOperators` belong to this commit
export const COMMIT = '1208ecff78e617762ca5d85d2bcdd75a06cc7a13'
const SHA256 = '5d1196e42858c9006a0e23a726877d112f2b56de3df8e31392dee577966769df'

/** The modules that emitted TLA+ extends, each with the Community Modules that it needs, itself included */
export const communityModules = {
  SequencesExt: ['SequencesExt', 'FiniteSetsExt', 'Folds', 'Functions'],
  FiniteSetsExt: ['FiniteSetsExt', 'Folds', 'Functions'],
}

export type CommunityModule = keyof typeof communityModules

/** The operators of `communityModules`, all of which EXTENDS brings into scope */
export const communityOperators = new Set(
  `
   AllSubSeqs AntiFunction Bijection BoundedSeq Choices ChooseUnique CommonPrefixes Cons Contains
   ExistsBijection ExistsInjection ExistsSurjection FlattenSeq FlattenSet FoldFunction
   FoldFunctionOnSet FoldLeft FoldLeftDomain FoldRight FoldRightDomain FoldSeq FoldSet Front
   IndexFirstSubSeq Injection InsertAt Interleave Inverse IsInjective IsPrefix IsRestriction
   IsSorted IsStrictPrefix IsStrictSuffix IsSuffix kSubset Last LongestCommonPrefix
   MapThenFoldSet MapThenSumSet Max Min Pointwise Prefixes ProductSet Quantify Range ReduceSet
   Remove RemoveAt RemoveFirst RemoveFirstMatch ReplaceAll ReplaceAllSubSeqs ReplaceAt
   ReplaceFirstSubSeq ReplaceSubSeqAt Restrict RestrictDomain RestrictValues Reverse SelectInSeq
   SelectInSubSeq SelectLastInSeq SelectLastInSubSeq SeqMod SeqOf SetToAllKPermutations SetToSeq
   SetToSeqs SetToSortSeq Snoc SubSeqs Suffixes SumFunction SumFunctionOnSet SumSet Surjection
   SymDiff ToBag ToSet TupleOf Zip
  `
    .trim()
    .split(/\s+/)
)

/**
 * The files of the modules `extended` and of the modules that they need, which are downloaded
 * into Quint's configuration directory the first time that any is needed.
 */
export async function communityModuleFiles(extended: CommunityModule[]): Promise<Either<string, TlaModuleFile[]>> {
  const distDir = communityModulesDir(COMMIT)
  const installed = join(distDir, 'modules')
  const dir = existsSync(installed)
    ? right<string, string>(installed)
    : await downloadAndUnpack(
        `https://github.com/tlaplus/CommunityModules/archive/${COMMIT}.tar.gz`,
        distDir,
        'modules',
        SHA256,
        1
      )
  const names = new Set(extended.flatMap(name => communityModules[name]))
  return dir.map(path => [...names].map(name => ({ name, text: readFileSync(join(path, `${name}.tla`), 'utf8') })))
}
