import { defineNode } from "../../core/nodes/defineNode";
import { DEFAULT_CURVE } from "../../core/nodes/FXParamSpec";
import { fitCurve } from "./curveFit";

/**
 * Curve: remaps a scalar `t` through an editable curve whose anchors are individually `smooth`
 * (Catmull-Rom) or `sharp` (linear corner). Compiles to the cheapest polynomials that draw it (see
 * `fitCurve`), unlike the behavior-only `value`/`curve` LUT.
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
  build: ({ inputs, params, fn, local }) => {
    const { start, pieces } = fitCurve(params.curve);
    return { out: local("curveValue", fn.ramp(inputs["t"], start, pieces)) };
  },
});
