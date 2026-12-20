/**
 * The weights the function registries count a call's work by, in scalar operations (see
 * `operationCount`): shared by the registry modules so a helper's count is built from the same
 * prices as the builtins it calls.
 */

/** The operations of one texture fetch, a texel of a data texture or a filtered sample. */
export const FX_TEXTURE_FETCH_OPERATIONS = 8;

/** A square root or its inverse. */
export const FX_SQRT_WEIGHT = 2;

/** `clamp`: a min and a max. */
export const FX_CLAMP_WEIGHT = 2;

/** A vec3 cross product: six multiplies and three subtracts, as three multiply-subtracts each. */
export const FX_CROSS_OPERATIONS = 6;

/** A dot product of `components` components: that many multiplies and one add fewer. */
export function dotOperationsOf(components: number): number {
  return 2 * components - 1;
}

/** A fixed count, whatever the call's types. */
export function fixedOperations(count: number): () => number {
  return () => count;
}
