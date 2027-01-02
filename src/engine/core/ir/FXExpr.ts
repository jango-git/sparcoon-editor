import type { FXValueType } from "../socket/FXValueType";

/**
 * A node of sparcoon's backend-neutral IR. Immutable once built - only `FXExprBuilder`'s
 * builders construct one and enforce type rules; printers trust the tree without re-checking.
 */
export type FXExpr =
  /**
   * A literal: one component for a scalar, N for a vector. `authored` marks a number the effect's
   * author set, as against one its node's code fixes - what a program shared between effects takes
   * as data (see `FXProgramConstants`). It changes neither the value nor how it prints.
   */
  | {
      readonly kind: "lit";
      readonly type: FXValueType;
      readonly values: readonly number[];
      readonly authored?: true;
    }
  /** A reference to a named value; how it prints depends on {@link FXRefKind}. */
  | {
      readonly kind: "ref";
      readonly type: FXValueType;
      readonly ref: FXRefKind;
      readonly name: string;
    }
  | {
      readonly kind: "bin";
      readonly type: FXValueType;
      readonly op: FXBinOp;
      readonly a: FXExpr;
      readonly b: FXExpr;
    }
  | { readonly kind: "un"; readonly type: FXValueType; readonly op: FXUnOp; readonly a: FXExpr }
  /** A call into the function registry (`sin`, `mix`, `length`, ...). */
  | {
      readonly kind: "call";
      readonly type: FXValueType;
      readonly fn: string;
      readonly args: readonly FXExpr[];
    }
  /** Component selection/reorder; `channels` is `"x"`..`"wzyx"`. */
  | {
      readonly kind: "swizzle";
      readonly type: FXValueType;
      readonly a: FXExpr;
      readonly channels: string;
    }
  /** Column extraction: the `index`-th column of a `matN`, as a `vecN` (column-major, `m[i]`). */
  | {
      readonly kind: "column";
      readonly type: FXValueType;
      readonly a: FXExpr;
      readonly index: number;
    }
  /** Assembles a `vecN` from scalars and/or shorter vectors. */
  | { readonly kind: "construct"; readonly type: FXValueType; readonly args: readonly FXExpr[] }
  /** Branchless select: `cond ? a : b`, both branches evaluated by value. */
  | {
      readonly kind: "select";
      readonly type: FXValueType;
      readonly cond: FXExpr;
      readonly a: FXExpr;
      readonly b: FXExpr;
    }
  | FXRampExpr
  /**
   * Escape hatch for code the IR can't express; `deps` substitute into `code` as `$0`, `$1`, ...
   * The author owns `type`/`language` - the mismatched-language backend throws rather than print it.
   * `pure`: the code is a function of its `deps` alone (and of helpers its node emits) - no stage
   * builtin, texture, derivative or impure call - so it varies exactly as its deps do and may be
   * computed in any stage they are available in. Absent, the compiler keeps it where it was
   * written.
   */
  | {
      readonly kind: "raw";
      readonly type: FXValueType;
      readonly language: "glsl" | "js";
      readonly code: string;
      readonly deps: readonly FXExpr[];
      readonly pure?: true;
      /** Absent: the code takes its deps at high precision, a sampler aside. */
      readonly precisionFlow?: FXPrecisionFlow;
      /** The scalar operations the code costs, its deps aside (see `operationCount`). */
      readonly operations: number;
    };

/**
 * A piecewise-polynomial ramp of the scalar `t`: `start` plus what each piece adds over its span.
 * Pieces lie in order of position and do not overlap. Every number of it is the author's (a curve,
 * a gradient).
 */
export interface FXRampExpr {
  readonly kind: "ramp";
  readonly type: FXValueType;
  readonly t: FXExpr;
  readonly start: readonly number[];
  readonly pieces: readonly FXRampPiece[];
}

/**
 * One piece of a ramp: from `position` on it adds a polynomial of the fraction of its span passed,
 * `clamp((t - position) * inverseSpan, 0, 1)`. The polynomial has no constant term, so before the
 * piece it adds nothing, and past it the sum of its coefficients.
 */
export interface FXRampPiece {
  readonly position: number;
  readonly inverseSpan: number;
  /** The coefficient of each power, from the first up, as wide as the ramp: one makes a line. */
  readonly coefficients: readonly (readonly number[])[];
}

/**
 * What precision an operation needs of its operands for a result of medium precision, and what it
 * makes of an operand that has to stay high:
 * - `passes`: medium is enough, since the result is about as precise as the operands. One that has
 *   to stay high, such as a position far from the origin, makes a result that has to;
 * - `bounded`: medium is enough too, and the result lies in a range of its own, so it holds nothing
 *   that has to stay high.
 *
 * Any other operation needs its operands at high precision, such as one that wraps or cuts them.
 */
export type FXPrecisionFlow = "passes" | "bounded";

/** Binary operators. Arithmetic returns `T`; comparisons return `float` (0/1). */
export type FXBinOp = "add" | "sub" | "mul" | "div" | "mod" | "lt" | "le" | "gt" | "ge" | "eq";

export type FXUnOp = "neg";

/**
 * Where a {@link FXExpr} reference draws its value from. A `local`'s name is CSE-generated
 * (SSA-style); `uniform`/`binding`/`targetInput` resolve via the backend's ref resolver. An
 * `attribute` names a vertex attribute of a sampled mesh for `vertexAttribute` alone: a behavior
 * compiler replaces the call before it prints.
 */
export type FXRefKind = "local" | "uniform" | "binding" | "targetInput" | "attribute";
