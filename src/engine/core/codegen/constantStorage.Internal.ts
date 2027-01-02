/**
 * Where a Standard-tier program keeps the numbers the effect's author set: in its code, where the
 * driver folds them, or in uniform arrays, so that programs differing only in those numbers are one
 * and the same text. Baseline programs always keep them in the code.
 */
export type FXConstantStorage = "code" | "uniforms";

/** The components of a vector of an {@link FXConstantArray}. */
export const CONSTANT_VECTOR_COMPONENTS = 4;

/** A `uniform vec4 <name>[<length>]` of a program and the numbers in it, four a vector. */
export interface FXConstantArray {
  readonly name: string;
  readonly length: number;
  readonly values: readonly number[];
  /** Medium precision is enough for every number in it. */
  readonly mediumPrecision?: true;
}

/** What a program whose authored numbers are in uniforms has beside its code. */
export interface FXStoredConstants {
  readonly arrays: readonly FXConstantArray[];
  /** The GLSL functions its code reads the arrays through. */
  readonly functions: readonly string[];
}
