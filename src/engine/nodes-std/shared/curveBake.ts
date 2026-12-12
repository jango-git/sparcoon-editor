import type { FXExpr } from "../../core/ir/FXExpr";
import type { FXExprBuilderApi } from "../../core/nodes/defineNode";
import { defineNode } from "../../core/nodes/defineNode";
import { bakedCurveKnots } from "../../core/nodes/FXCurveSampling";
import type { FXCurveData } from "../../core/nodes/FXParamSpec";
import { DEFAULT_CURVE } from "../../core/nodes/FXParamSpec";

/**
 * Bakes a `curve` param into a piecewise-linear `mix` chain at compile time, so it runs in GLSL and
 * JS alike. Also holds the `ramp` node.
 */

/**
 * Bakes an editable scalar curve into an IR expression: pre-sampled in JS at adaptively placed
 * knots, then emitted as a piecewise-linear `mix` chain over those literals (the float twin of
 * the gradient evaluator in `shared/color.ts`) - no LUT, no texture.
 */
function evalCurve(curve: FXCurveData, t: FXExpr, fn: FXExprBuilderApi): FXExpr {
  const knots = bakedCurveKnots(curve);
  const firstKnot = knots[0];
  if (firstKnot === undefined) {
    return fn.lit(0);
  }
  let value: FXExpr = fn.lit(firstKnot.value);
  for (let i = 0; i < knots.length - 1; i++) {
    const segmentStart = knots[i];
    const segmentEnd = knots[i + 1];
    if (segmentStart === undefined || segmentEnd === undefined) {
      continue;
    }
    const span = segmentEnd.position - segmentStart.position;
    const inverseSpan = span > 1e-9 ? 1 / span : 0;
    const localT = fn.call(
      "clamp",
      fn.mul(fn.sub(t, fn.lit(segmentStart.position)), fn.lit(inverseSpan)),
      fn.lit(0),
      fn.lit(1),
    );
    value = fn.call("mix", value, fn.lit(segmentEnd.value), localT);
  }
  return value;
}

/**
 * Curve: remaps a scalar `t` through an editable curve whose anchors are individually `smooth`
 * (Catmull-Rom) or `sharp` (linear corner). Bakes inline, unlike the behavior-only `value`/`curve` LUT.
 */
export const fxRamp = defineNode({
  type: "ramp",
  domain: "shared",
  stage: "param",
  phase: "param",
  category: "math",
  inputs: { t: { type: "float", value: 0, min: 0, max: 1, step: 0.01 } },
  outputs: { out: { type: "float" } },
  params: {
    curve: { kind: "structural", type: "curve", default: DEFAULT_CURVE },
  },
  build: ({ inputs, params, fn, local }) => ({
    out: local("curveValue", evalCurve(params.curve, inputs["t"], fn)),
  }),
});
