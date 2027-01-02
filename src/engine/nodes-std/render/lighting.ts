import { FX_LIGHTING_INTRINSIC, type FXLightingIntrinsicName } from "sparcoon/editor";

import type { FXExpr } from "../../core/ir/FXExpr";
import type {
  FXExprBuilderApi,
  FXNodeDefinition,
  FXResolvedInputs,
} from "../../core/nodes/defineNode";
import { defineNode } from "../../core/nodes/defineNode";
import { FX_VALUE_TYPES } from "../../core/socket/FXValueType";

/**
 * A lighting node shades a color through a runtime intrinsic (`build` emits a bare call).
 * `lightingIntrinsic` lets `collectRenderCapabilities` collect which functions the runtime material
 * must define.
 */

const VEC4 = FX_VALUE_TYPES.vec4;

/** The inputs every lighting node opens with: the color to shade and the normal to shade it by. */
const SHADED_INPUTS = {
  color: { type: "vec4", value: [1, 1, 1, 1], color: true },
  // Unconnected -> the world-space `geometryNormal` builtin (the particle's surface normal).
  normal: { type: "vec3", required: false },
} as const;

/** The input every lighting node closes with: unlit color added on top. */
const EMISSION_INPUT = {
  emission: { type: "vec4", value: [0, 0, 0, 1], color: true },
} as const;

type FXShadedInputs = typeof SHADED_INPUTS & typeof EMISSION_INPUT;

/** The descriptor fields {@link shading} fills in. */
interface FXShadingParts<I extends FXShadedInputs> {
  readonly reads: readonly string[];
  readonly lightingIntrinsic: FXLightingIntrinsicName;
  readonly build: (args: {
    inputs: FXResolvedInputs<FXShadedInputs> & FXResolvedInputs<I>;
    target: { read: (name: string) => FXExpr };
    fn: FXExprBuilderApi;
  }) => Record<string, FXExpr>;
}

/**
 * The lighting part of a lighting node's descriptor: the intrinsic it calls, the normal it falls
 * back to, and its build - `intrinsic(color, normal, ...settings(inputs))` with the emission added
 * on top. Emission rgb is added and the input alpha kept (the shaded one, by the intrinsics' ABI),
 * so a default-black emission is a no-op, and it bypasses lighting by construction. `settings` picks the intrinsic's further arguments, in
 * its parameter order.
 */
function shading<I extends FXShadedInputs>(
  intrinsic: FXLightingIntrinsicName,
  operations: number,
  settings: (inputs: FXResolvedInputs<I>) => readonly FXExpr[] = () => [],
): FXShadingParts<I> {
  return {
    reads: ["geometryNormal"],
    lightingIntrinsic: intrinsic,
    build: ({ inputs, target, fn }): Record<string, FXExpr> => {
      const extra = settings(inputs);
      const placeholders = ["$0", "$1", ...extra.map((_, index) => `$${index + 2}`)];
      const shaded = fn.passingPrecision(
        fn.raw(
          VEC4,
          "glsl",
          `${intrinsic}(${placeholders.join(", ")})`,
          operations,
          inputs.color,
          inputs.normal ?? target.read("geometryNormal"),
          ...extra,
        ),
      );
      // Every intrinsic returns its input alpha: said here, it is read straight off the input, so
      // a program needing only the alpha (the shadow caster) computes no lighting.
      return {
        color: fn.construct(
          VEC4,
          fn.add(fn.swizzle(shaded, "xyz"), fn.swizzle(inputs.emission, "xyz")),
          fn.swizzle(inputs.color, "w"),
        ),
      };
    },
  };
}

/** Lambert's intrinsic: direct lights, shadows and an indirect probe. It loops over the scene's
 *  lights, so the count is an order of magnitude. */
const LAMBERT_OPERATIONS = 60;

/** Lambert's light loop with a wrapped term and a scatter pow per light, and the input clamps. */
const HALF_LIT_OPERATIONS = 68;

/** Indirect light only, no light loop or shadow sampling: a probe and hemisphere evaluation. */
const AMBIENT_OPERATIONS = 30;

/** Diffuse Lambert shading (direct + indirect + shadows) applied to the input color. */
export const fxLambertShading = defineNode({
  type: "lambert-shading",
  domain: "render",
  stage: "fragment",
  category: "lighting",
  inputs: { ...SHADED_INPUTS, ...EMISSION_INPUT },
  outputs: { color: { type: "vec4" } },
  params: {},
  ...shading(FX_LIGHTING_INTRINSIC.lambert, LAMBERT_OPERATIONS),
});

const HALF_LIT_INPUTS = {
  ...SHADED_INPUTS,
  wrap: { type: "float", value: 1, min: 0, max: 1, step: 0.01 },
  // In Lambert's units: 1 glows as bright as a fully lit face.
  scatter: { type: "float", value: 0.5, min: 0, max: 2, step: 0.01 },
  focus: { type: "float", value: 8, min: 1, max: 64, step: 0.5 },
  ...EMISSION_INPUT,
} as const;

/**
 * Lambert with a soft terminator and light scattered through toward the camera - smoke, dust,
 * clouds: `wrap` lifts the unlit side (0 = Lambert, 1 = half-Lambert), `scatter` adds the glow of a
 * light behind the particle and `focus` narrows it around the light's direction.
 */
export const fxHalfLitShading = defineNode({
  type: "half-lit-shading",
  domain: "render",
  stage: "fragment",
  category: "lighting",
  inputs: HALF_LIT_INPUTS,
  outputs: { color: { type: "vec4" } },
  params: {},
  ...shading<typeof HALF_LIT_INPUTS>(
    FX_LIGHTING_INTRINSIC.halfLit,
    HALF_LIT_OPERATIONS,
    (inputs) => [inputs.wrap, inputs.scatter, inputs.focus],
  ),
});

/** Indirect-only diffuse shading (ambient + light probe / SH + hemisphere; no direct lights/shadows). */
export const fxAmbientShading = defineNode({
  type: "ambient-shading",
  domain: "render",
  stage: "fragment",
  category: "lighting",
  inputs: { ...SHADED_INPUTS, ...EMISSION_INPUT },
  outputs: { color: { type: "vec4" } },
  params: {},
  ...shading(FX_LIGHTING_INTRINSIC.ambient, AMBIENT_OPERATIONS),
});

/** All standard lighting node definitions. */
export const FX_RENDER_LIGHTING_NODES: readonly FXNodeDefinition[] = [
  fxLambertShading,
  fxHalfLitShading,
  fxAmbientShading,
];
