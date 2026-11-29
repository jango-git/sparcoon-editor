import type { FXSimulationSpace } from "sparcoon";

import type { FXExpr } from "../ir/FXExpr";
import type { FXExprBuilderApi } from "../ir/FXExprBuilder";
import { FX_VALUE_TYPES } from "../socket/FXValueType";

/**
 * A graph's values are in its emitter's simulation space. A target hands its own inputs over in
 * that space. A node that computes a value in the world itself (a point on a mesh of the scene,
 * the scene depth, a value given in world coordinates) converts it with these, through the
 * simulation matrix every target offers under {@link FX_SIMULATION_MATRIX_INPUT}. In a world-space
 * emitter each returns its value as it is. In an emitter-space one the matrix is the same for every
 * particle, so its inverse is computed once per call or tick.
 */

/** What an artifact says of `space`: nothing for the world, which the runtime assumes. */
export function artifactSpaceField(space: FXSimulationSpace): { simulationSpace?: FXSimulationSpace } {
  return space === "world" ? {} : { simulationSpace: space };
}

/** {@link artifactSpaceField} as the lines of an artifact literal, at `indent`. */
export function artifactSpaceLines(space: FXSimulationSpace, indent: string): string[] {
  return space === "world" ? [] : [`${indent}simulationSpace: ${JSON.stringify(space)},`];
}

/** The simulation space into the world: the target input both domains read it by. */
export const FX_SIMULATION_MATRIX_INPUT = "fxSimulationMatrix";

const VEC4 = FX_VALUE_TYPES.vec4;
const MAT3 = FX_VALUE_TYPES.mat3;

/** The reads a node converting by these needs. */
export const SPACE_READS: readonly string[] = [FX_SIMULATION_MATRIX_INPUT];

interface FXSpaceContext {
  readonly target: { read: (name: string) => FXExpr; simulationSpace: FXSimulationSpace };
  readonly local: (hint: string, expr: FXExpr) => FXExpr;
  readonly fn: FXExprBuilderApi;
}

/** What a vector is, which decides how it changes space. */
export type FXSpaceKind = "point" | "direction" | "normal";

function simulationMatrix({ target }: FXSpaceContext): FXExpr {
  return target.read(FX_SIMULATION_MATRIX_INPUT);
}

function worldToSimulationMatrix(context: FXSpaceContext): FXExpr {
  return context.local("sp_inverse", context.fn.call("inverse", simulationMatrix(context)));
}

/** `matrix` applied to `vector` as a `kind`: a point with `w` 1, a direction with `w` 0, a
 *  normal through the transpose of `inverse` (the inverse of `matrix`), renormalized. */
function apply(
  vector: FXExpr,
  kind: FXSpaceKind,
  matrix: FXExpr,
  inverse: () => FXExpr,
  { fn }: FXSpaceContext,
): FXExpr {
  switch (kind) {
    case "point":
      return fn.swizzle(fn.mul(matrix, fn.construct(VEC4, vector, fn.lit(1))), "xyz");
    case "direction":
      return fn.mul(fn.construct(MAT3, matrix), vector);
    case "normal":
      return fn.call(
        "normalize",
        fn.mul(fn.call("transpose", fn.construct(MAT3, inverse())), vector),
      );
  }
}

/** The world-space `vector` in the simulation space. */
export function worldToSimulation(
  vector: FXExpr,
  kind: FXSpaceKind,
  context: FXSpaceContext,
): FXExpr {
  if (context.target.simulationSpace === "world") {
    return vector;
  }
  return apply(
    vector,
    kind,
    worldToSimulationMatrix(context),
    () => simulationMatrix(context),
    context,
  );
}

/** The simulation-space `vector` in the world. */
export function simulationToWorld(
  vector: FXExpr,
  kind: FXSpaceKind,
  context: FXSpaceContext,
): FXExpr {
  if (context.target.simulationSpace === "world") {
    return vector;
  }
  return apply(
    vector,
    kind,
    simulationMatrix(context),
    () => worldToSimulationMatrix(context),
    context,
  );
}
