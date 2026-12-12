/**
 * Spawn actions as the runtime fires them: a play's authored rate curve baked to the runtime's
 * piecewise-linear `FXRateCurve`.
 */

import type { FXRateCurve, FXSpawnAction } from "sparcoon";

import { bakedCurveKnots } from "../engine/core/nodes/FXCurveSampling";
import type { FXCurveData } from "../engine/core/nodes/FXParamSpec";
import { emissionBasisField, type SpawnAction } from "../model/editorState";
import { isFiniteNumber, isRecord } from "../util/guards";

/**
 * `action` as the runtime's `FXSpawnAction`, with only the fields its kind carries. A play's rate
 * curve is kept on a play with a duration above 0 and dropped on one without end, which has no
 * duration to lay it over, and a curve with no points is dropped as well.
 */
export function runtimeSpawnAction(action: SpawnAction): FXSpawnAction {
  if (action.kind === "burst") {
    return { kind: "burst", count: action.count };
  }
  const rateCurve =
    action.rateCurve !== undefined && action.duration > 0 ? bakedRateCurve(action.rateCurve) : [];
  return {
    kind: "play",
    rate: action.rate,
    duration: action.duration,
    ...emissionBasisField(action.over ?? "time"),
    ...(rateCurve.length > 0 ? { rateCurve } : {}),
  };
}

/**
 * `curve` as `[position, multiplier]` points: the smooth curve sampled where linear segments
 * follow it closely (as the Curve node bakes it), a multiplier below 0 raised to 0.
 */
function bakedRateCurve(curve: FXCurveData): FXRateCurve {
  return bakedCurveKnots(curve).map((knot) => [knot.position, Math.max(0, knot.value)] as const);
}

/**
 * `raw` as a rate curve, or `undefined` when it has no point with a finite position and value: each
 * position clamped into `[0, 1]`, the points sorted by it, an interpolation other than `"sharp"`
 * read as smooth, and a value window kept only when both its ends are finite numbers.
 */
export function normalizeRateCurve(raw: unknown): FXCurveData | undefined {
  if (!isRecord(raw) || !Array.isArray(raw["points"])) {
    return undefined;
  }
  const points: FXCurveData["points"][number][] = [];
  for (const point of raw["points"] as readonly unknown[]) {
    if (isRecord(point) && isFiniteNumber(point["position"]) && isFiniteNumber(point["value"])) {
      points.push({
        position: Math.min(1, Math.max(0, point["position"])),
        value: point["value"],
        interpolation: point["interpolation"] === "sharp" ? "sharp" : "smooth",
      });
    }
  }
  if (points.length === 0) {
    return undefined;
  }
  points.sort((a, b) => a.position - b.position);
  const min = raw["min"];
  const max = raw["max"];
  return isFiniteNumber(min) && isFiniteNumber(max) ? { points, min, max } : { points };
}
