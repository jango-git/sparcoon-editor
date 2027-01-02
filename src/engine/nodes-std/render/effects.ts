import { FXCompilerErrorException } from "../../core/compiler/FXCompilerError";
import type { FXExpr } from "../../core/ir/FXExpr";
import { litVec } from "../../core/ir/FXExprBuilder";
import type { FXGLSLHelperName } from "../../core/ir/FXHelpers.Internal";
import type { FXExprBuilderApi, FXNodeDefinition } from "../../core/nodes/defineNode";
import { defineNode } from "../../core/nodes/defineNode";
import { FX_VALUE_TYPES } from "../../core/socket/FXValueType";

/**
 * Standard-library render effect nodes (fragment): compositing, masks, normals. GLSL with no IR
 * form (blend math, noise, spherical normal) is emitted as `raw` over `emitHelper`-installed helpers.
 */

const FLOAT = FX_VALUE_TYPES.float;
const VEC3 = FX_VALUE_TYPES.vec3;
const VEC4 = FX_VALUE_TYPES.vec4;

/** The blend modes `blend` implements - the single source for its enum options and switch. */
const BLEND_MODES = ["normal", "add", "multiply", "screen"] as const;
type FXBlendMode = (typeof BLEND_MODES)[number];

/** `fxBlendNormal`: the alpha composite (3), the rgb blend (13) and the divide by the alpha (6). */
const BLEND_NORMAL_OPERATIONS = 22;

/** `fxApplySphericalClip`: the distance from the centre (7) and its smoothstep (11). */
const SPHERICAL_CLIP_OPERATIONS = 18;

/** `fxDepthFade`: the viewport offset and scale (2), one depth fetch, two window-depth decodes
 *  (~5 each), the gap, the divide and the clamp. */
const DEPTH_FADE_OPERATIONS = 18;

/** `fxLightnessBlendingMask`: the luminance dot (5), the edge guard (2) and the smoothstep (11). */
const LIGHTNESS_MASK_OPERATIONS = 18;

/** `fxTangentToWorldNormal`: two normalizes (15 each), a dot (5), a scale and subtract (6), a
 *  cross (9) and a mat3*vec3 (15). */
const TANGENT_TO_WORLD_OPERATIONS = 65;

/** `fxComputeSphericalNormal`: the centred UV (4), a dot (3), a subtract and max (2), a sqrt (2) and
 *  a normalize (15). */
const SPHERICAL_NORMAL_OPERATIONS = 26;

/** `fxUnpackNormal`: the unpack (6) and the xy scale (2). */
const UNPACK_NORMAL_OPERATIONS = 8;

/** Composites `blend` over `base` with a chosen (structural) mode. */
export const fxBlend = defineNode({
  type: "blend",
  domain: "render",
  stage: "fragment",
  category: "color",
  inputs: {
    base: { type: "vec4", required: true, value: [1, 1, 1, 1], color: true },
    blend: { type: "vec4", required: true, value: [1, 1, 1, 1], color: true },
  },
  outputs: { color: { type: "vec4" } },
  params: {
    mode: {
      kind: "structural",
      type: "enum",
      options: BLEND_MODES,
      default: "normal",
    },
  },
  build: ({ inputs, params: parameters, emitHelper, fn }) => {
    const base = inputs["base"];
    const blend = inputs["blend"];
    // Exhaustive over BLEND_MODES: a missing case is a `never` compile error.
    const mode = parameters.mode as FXBlendMode;
    switch (mode) {
      case "normal":
        emitHelper("FX_GLSL_BLEND_NORMAL");
        return {
          color: fn.passingPrecision(
            fn.pureRaw(VEC4, "glsl", "fxBlendNormal($0, $1)", BLEND_NORMAL_OPERATIONS, base, blend),
          ),
        };
      case "add":
        return { color: fn.add(base, blend) };
      case "multiply":
        return { color: fn.mul(base, blend) };
      case "screen": {
        const one = litVec(1, 1, 1, 1);
        return { color: fn.sub(one, fn.mul(fn.sub(one, base), fn.sub(one, blend))) };
      }
      default: {
        // Unreachable: coerce rejects other values.
        const unreachable: never = mode;
        throw new FXCompilerErrorException({
          code: "unhandled-blend-mode",
          message: `blend: unsupported mode "${String(unreachable)}"`,
          params: { mode: String(unreachable) },
        });
      }
    }
  },
});

/** Multiplies alpha by a soft circular mask centered on the UV. */
export const fxSphericalClip = defineNode({
  type: "spherical-clip",
  domain: "render",
  stage: "fragment",
  category: "mask",
  inputs: {
    color: { type: "vec4", value: [1, 1, 1, 1], color: true },
    innerRadius: { type: "float", value: 0.3, min: 0, max: 0.5, step: 0.01 },
  },
  outputs: { color: { type: "vec4" } },
  params: {},
  reads: ["p_uv"],
  build: ({ inputs, target, emitHelper, fn }) => {
    emitHelper("FX_GLSL_SPHERICAL_CLIP");
    const clip = fn.pureRaw(
      VEC4,
      "glsl",
      "fxApplySphericalClip($0, $1)",
      SPHERICAL_CLIP_OPERATIONS,
      target.read("p_uv"),
      inputs["innerRadius"],
    );
    return { color: fn.mul(inputs["color"], clip) };
  },
});

/** Erodes alpha with a noise field advancing over the particle lifetime (dissolve). */
export const fxDissolve = defineNode({
  type: "dissolve",
  domain: "render",
  stage: "fragment",
  category: "mask",
  inputs: {
    color: { type: "vec4", required: true, value: [1, 1, 1, 1], color: true },
    scale: { type: "float", value: 4, min: 0, max: 64, step: 0.5 },
    edge: { type: "float", value: 0.1, min: 0, max: 2, step: 0.01 },
  },
  outputs: { color: { type: "vec4" } },
  params: {},
  reads: ["PARTICLE_AGE", "PARTICLE_LIFETIME", "p_uv"],
  build: ({ inputs, target, local, fn }) => {
    const progress = local(
      "dissolveProgress",
      fn.call("saturate", fn.div(target.read("PARTICLE_AGE"), target.read("PARTICLE_LIFETIME"))),
    );
    // The shared noise primitive returns [-1, 1]; remap to [0, 1] to compare against progress.
    const noiseValue = fn.add(
      fn.mul(fn.call("noise", fn.mul(target.read("p_uv"), inputs["scale"])), fn.lit(0.5)),
      fn.lit(0.5),
    );
    // max(edge, 1e-4) keeps the smoothstep span non-zero (edge has min 0), so a zero edge is a
    // hard cut rather than undefined GLSL / a NaN alpha.
    const edgeSpan = fn.call("max", inputs["edge"], fn.lit(1e-4));
    const mask = fn.call("smoothstep", progress, fn.add(progress, edgeSpan), noiseValue);
    return {
      color: fn.construct(
        VEC4,
        fn.swizzle(inputs["color"], "xyz"),
        fn.mul(fn.swizzle(inputs["color"], "w"), mask),
      ),
    };
  },
});

/**
 * Fades over `distance` world units in front of the opaque scene: 0 where the fragment touches it,
 * 1 from `distance` away - soft particles times alpha, an intersection glow as one minus it. The
 * runtime defines `fxDepthFade` from the depth of whichever camera draws, and gives 1 (a hard
 * edge) where that camera has none. Reading depth, a graph with it renders only in `blending`.
 */
export const fxDepthFade = defineNode({
  type: "depth-fade",
  domain: "render",
  stage: "fragment",
  category: "mask",
  inputs: {
    distance: { type: "float", value: 0.5, min: 0, max: 10, step: 0.05 },
  },
  outputs: { fade: { type: "float" } },
  params: {},
  readsSceneDepth: true,
  build: ({ inputs, fn }) => ({
    fade: fn.raw(FLOAT, "glsl", "fxDepthFade($0)", DEPTH_FADE_OPERATIONS, inputs["distance"]),
  }),
});

/** Fades a color's contribution by its own brightness (dark pixels drop out). */
export const fxLightnessBlendingMask = defineNode({
  type: "lightness-blending-mask",
  domain: "render",
  stage: "fragment",
  category: "mask",
  inputs: {
    color: { type: "vec4", required: true, value: [1, 1, 1, 1], color: true },
    edge0: { type: "float", value: 0.3, min: 0, max: 2, step: 0.01 },
    edge1: { type: "float", value: 0.7, min: 0, max: 2, step: 0.01 },
  },
  outputs: { color: { type: "vec4" } },
  params: {},
  build: ({ inputs, emitHelper, fn }) => {
    emitHelper("FX_GLSL_LIGHTNESS_BLENDING_MASK");
    const mask = fn.pureRaw(
      FLOAT,
      "glsl",
      "fxLightnessBlendingMask($0, $1, $2)",
      LIGHTNESS_MASK_OPERATIONS,
      inputs["color"],
      inputs["edge0"],
      inputs["edge1"],
    );
    return { color: fn.mul(inputs["color"], mask) };
  },
});

/** Emits the shared surface-frame helper and rotates a tangent-space normal into world. */
function tangentToWorldNormal(
  tangentNormal: FXExpr,
  target: { read: (name: string) => FXExpr },
  emitHelper: (helper: FXGLSLHelperName) => void,
  fn: FXExprBuilderApi,
): FXExpr {
  emitHelper("FX_GLSL_TANGENT_TO_WORLD_NORMAL");
  return fn.passingPrecision(
    fn.pureRaw(
      VEC3,
      "glsl",
      "fxTangentToWorldNormal($0, $1, $2)",
      TANGENT_TO_WORLD_OPERATIONS,
      tangentNormal,
      target.read("geometryNormal"),
      target.read("geometryTangent"),
    ),
  );
}

/** The particle's world-space surface normal (the `geometryNormal` builtin) - the runtime always
 *  computes it, and it's the base of the surface frame every tangent-space normal rotates through. */
export const fxSurfaceNormal = defineNode({
  type: "surface-normal",
  domain: "render",
  stage: "fragment",
  category: "normal",
  inputs: {},
  outputs: { normal: { type: "vec3" } },
  params: {},
  reads: ["geometryNormal"],
  build: ({ target }) => ({ normal: target.read("geometryNormal") }),
});

/** Derives a rounded (spherical) surface normal from the billboard UV, in tangent space rotated to
 *  world through the shared surface frame - correct even when the billboard has roll. */
export const fxSphericalNormal = defineNode({
  type: "spherical-normal",
  domain: "render",
  stage: "fragment",
  category: "normal",
  inputs: {},
  outputs: { normal: { type: "vec3" } },
  params: {},
  reads: ["p_uv", "geometryNormal", "geometryTangent"],
  build: ({ target, emitHelper, fn }) => {
    emitHelper("FX_GLSL_SPHERICAL_NORMAL");
    const tangentNormal = fn.pureRaw(
      VEC3,
      "glsl",
      "fxComputeSphericalNormal($0)",
      SPHERICAL_NORMAL_OPERATIONS,
      target.read("p_uv"),
    );
    return { normal: tangentToWorldNormal(tangentNormal, target, emitHelper, fn) };
  },
});

/** Interprets a sampled color as a tangent-space normal map and rotates it into world space. Feed
 *  it a Texture node's color; `strength` scales the xy tilt (0 = flat). */
export const fxNormalMap = defineNode({
  type: "normal-map",
  domain: "render",
  stage: "fragment",
  category: "normal",
  inputs: {
    // Packed normal data (r,g,b -> tangent xyz), not a color to pick - the default is a flat
    // ("no bump") map: packed (0.5, 0.5, 1) unpacks to tangent (0, 0, 1).
    color: { type: "vec4", required: true, value: [0.5, 0.5, 1, 1] },
    strength: { type: "float", value: 1, min: 0, max: 4, step: 0.05 },
  },
  outputs: { normal: { type: "vec3" } },
  params: {},
  reads: ["geometryNormal", "geometryTangent"],
  build: ({ inputs, target, emitHelper, fn }) => {
    emitHelper("FX_GLSL_UNPACK_NORMAL");
    const tangentNormal = fn.passingPrecision(
      fn.pureRaw(
        VEC3,
        "glsl",
        "fxUnpackNormal($0, $1)",
        UNPACK_NORMAL_OPERATIONS,
        inputs["color"],
        inputs["strength"],
      ),
    );
    return { normal: tangentToWorldNormal(tangentNormal, target, emitHelper, fn) };
  },
});

/** All standard render effect node definitions. */
export const FX_RENDER_EFFECT_NODES: readonly FXNodeDefinition[] = [
  fxBlend,
  fxSphericalClip,
  fxDissolve,
  fxDepthFade,
  fxLightnessBlendingMask,
  fxSurfaceNormal,
  fxSphericalNormal,
  fxNormalMap,
];
