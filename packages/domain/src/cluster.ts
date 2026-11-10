// Cluster sets: one set performed in short blocks of reps with a short rest between blocks. The set keeps one load
// and the total reps (`values.reps`); `blocks` is the optional breakdown. Pure; see
// docs/superpowers/specs/2026-11-10-cluster-backoff-sets-design.md.

/** Rest started after each block of a cluster set; the rest timer's ±15 s buttons adjust it. */
export const CLUSTER_REST_SECONDS = 20;

/** Most blocks one cluster set can hold. */
export const MAX_CLUSTER_BLOCKS = 30;

/** Most reps in one block. */
export const MAX_CLUSTER_BLOCK_REPS = 999;

/**
 * The block breakdown of a set, only while it still adds up to the set's reps: the reps of a saved workout can be
 * edited by the user later, and a stale breakdown must not be shown.
 */
export function clusterBlocksOf(set: { blocks?: readonly number[]; reps?: number }): number[] | undefined {
  const blocks = set.blocks;
  if (!blocks || blocks.length === 0 || set.reps === undefined) return undefined;
  return blocks.reduce((sum, n) => sum + n, 0) === set.reps ? [...blocks] : undefined;
}
