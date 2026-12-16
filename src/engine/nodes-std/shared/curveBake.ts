import type { FXExpr } from "../../core/ir/FXExpr";
import type { FXExprBuilderApi } from "../../core/nodes/defineNode";
import { defineNode } from "../../core/nodes/defineNode";
import { bakedCurveKnots } from "../../core/nodes/FXCurveSampling";
import type { FXCurveData } from "../../core/nodes/FXParamSpec";
import { DEFAULT_CURVE } from "../../core/nodes/FXParamSpec";
import { knotRamp } from "./knotRamp";

/**
 * The `ramp` node: an editable scalar curve, pre-sampled at adaptively placed knots and evaluated as
 * a piecewise-linear ramp in GLSL and JS alike - no LUT, no texture.
 */

/** `curve` at `t`, through its baked knots. A zero-width segment is skipped. */
function evalCurve(curve: FXCurveData, t: FXExpr, fn: FXExprBuilderApi): FXExpr {
  const knots = bakedCurveKnots(curve).map(({ position, value }) => ({ position, value: [value] }));
  return knotRamp(t, knots, [0], { minimumSpan: 1e-9, inverseSpan: 0 }, fn);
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
