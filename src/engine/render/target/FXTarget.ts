import type { FXSimulationSpace } from "sparcoon";

import type { FXRatePolicy } from "../../core/codegen/rates.Internal";
import type { FXExpr } from "../../core/ir/FXExpr";
import type { FXExprBuilderApi } from "../../core/ir/FXExprBuilder";
import type { FXValueType } from "../../core/socket/FXValueType";
import type { FXShaderStage } from "../FXShaderStage";

/**
 * A value the host makes available to the graph (a "builtin"): particle age, uv,
 * view position, etc. Nodes reference these by name through the compiler context.
 */
export interface FXTargetInput {
  /** GLSL identifier as it appears in the host shader (e.g. `"p_uv"`). */
  readonly name: string;
  readonly type: FXValueType;
  /** Stages in which this input is legal to read (a builtin may span both). */
  readonly stages: readonly FXShaderStage[];
  /** How often its value changes (see {@link FXInputRate}) - what lets the compiler compute a
   *  fragment-stage value per vertex instead. Only the host knows it. */
  readonly rate: FXInputRate;
  /** Medium precision is enough for what is made of its value: it does not grow with the distance
   *  from the origin or with time. Only the host knows it. */
  readonly mediumPrecision?: true;
}

/**
 * How often a target input's value changes, slowest first:
 * - `frame`: once per draw, and known on the CPU before it - the clock, the pose the tick sampled,
 *   the object's motion, a parameter: what the draw stage may compute once per tick instead;
 * - `view`: once per draw, but per camera (the camera's own matrix and position), so only the
 *   GPU, drawing for a camera, has it;
 * - `primitive`: once per instanced primitive - a particle's own state, the same at all its
 *   vertices and fragments;
 * - `vertex`: per vertex, interpolated across the primitive (`p_uv`, the camera distance) - linear
 *   in between, so a nonlinear function of it is not;
 * - `fragment`: per fragment (the surface frame, normalized and faced per fragment).
 *
 * A fragment-stage value reading nothing faster than `primitive` is the same at every fragment of
 * a primitive, so the compiler may compute it per vertex and carry it across (see
 * `hoistToEarlyStage`); one reading nothing faster than `frame`, once per tick on the CPU.
 */
export type FXInputRate = "frame" | "view" | "primitive" | "vertex" | "fragment";

/** {@link FXInputRate} as the rank `classifyRates` joins over; rank 0 is a literal. */
export const FX_INPUT_RATE_RANK: Readonly<Record<FXInputRate, number>> = {
  frame: 1,
  view: 2,
  primitive: 3,
  vertex: 4,
  fragment: 5,
};

/**
 * An output slot the host expects the graph to fill (e.g. `albedo`, `normal`,
 * `emission`). Validation fails if a `required` slot is left unbound.
 */
export interface FXTargetOutput {
  readonly slot: string;
  readonly type: FXValueType;
  readonly stage: FXShaderStage;
  readonly required: boolean;
  /** Read by the target's {@link FXTarget.shadow} program alone: the color program neither
   *  computes nor carries it. */
  readonly shadowOnly?: true;
  /** Medium precision is enough for what the host does with its value. */
  readonly mediumPrecision?: true;
}

/**
 * What a host material offers a graph (inputs) and expects from it (outputs). The compiler
 * validates against it and produces an FXCompiledShader.
 */
export interface FXTarget {
  readonly name: string;
  readonly inputs: readonly FXTargetInput[];
  readonly outputs: readonly FXTargetOutput[];
  /**
   * The host's shadow program, when it casts shadows: the outputs it reads of the graph, each from
   * a target output. The compiler compiles it beside the color program from the same graph, cut
   * down to what these read (see `projectComponents`); an unbound output stays unbound in it.
   */
  readonly shadow?: readonly FXShadowOutput[];
  /** The space every value of the graph is in. */
  readonly simulationSpace: FXSimulationSpace;
  /**
   * What a read of an input stands for instead of the input itself, per stage: how a host whose
   * values are not in the space the input is named for hands them over in its own. Each alias
   * reads other inputs of the target directly.
   */
  readonly aliases?: Readonly<Record<string, (context: FXAliasContext) => FXExpr>>;
}

/** What an alias builds its expression with: the stage reading it, the IR builders, and the SSA
 *  local a value it shares across reads (such as one computed once per draw) is held in. */
export interface FXAliasContext {
  readonly stage: FXShaderStage;
  readonly fn: FXExprBuilderApi;
  readonly local: (hint: string, expr: FXExpr) => FXExpr;
}

export interface FXShadowOutput {
  /** The shadow program's slot. */
  readonly slot: string;
  /** The target output it reads. */
  readonly from: string;
  /** The components of `from` it reads (`"w"`); all of them when absent. */
  readonly channels?: string;
  /** Another shadow output that, bound, replaces this one: the host reads only one of the two,
   *  so this one is left unbound. */
  readonly unless?: string;
}

/**
 * The rates a render graph compiled against `target` reads at: each target input at its declared
 * {@link FXInputRate}, a uniform (a parameter, set from the CPU) once per frame. What the compiler cannot place - an impure call, a
 * `raw` not marked pure, anything else - is pinned at `fragment`, so nothing reading it moves.
 */
export function renderRatePolicy(
  target: FXTarget,
  isImpureCall: (fn: string) => boolean,
): FXRatePolicy {
  const rates = new Map(target.inputs.map((input) => [input.name, FX_INPUT_RATE_RANK[input.rate]]));
  const pinned = FX_INPUT_RATE_RANK.fragment;
  return {
    rateOfRef: (ref: Extract<FXExpr, { kind: "ref" }>): number => {
      switch (ref.ref) {
        case "targetInput":
          return rates.get(ref.name) ?? pinned;
        case "uniform":
          return FX_INPUT_RATE_RANK.frame;
        // A render graph reads no binding or attribute ref; a local one `classifyRates` resolves.
        case "local":
        case "binding":
        case "attribute":
          return pinned;
      }
    },
    isImpureCall,
    pinned,
  };
}
