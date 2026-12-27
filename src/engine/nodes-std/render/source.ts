import type { FXNodeDefinition } from "../../core/nodes/defineNode";
import { defineNode } from "../../core/nodes/defineNode";
import { FX_VALUE_TYPES } from "../../core/socket/FXValueType";

/**
 * Render source nodes that read a host builtin (UV, clock, camera distance, normalized life).
 * `stage: "param"` lets placement put the stage-agnostic ones in a vertex chain.
 */

/** The global clock (`u_time`, seconds since start) as a float source. */
export const fxTime = defineNode({
  type: "time",
  domain: "render",
  stage: "param",
  category: "source",
  inputs: {},
  outputs: { out: { type: "float" } },
  params: {},
  reads: ["u_time"],
  build: ({ target }) => ({ out: target.read("u_time") }),
});

/**
 * Time elapsed since the previous frame (`u_deltaTime`, seconds), supplied per frame by the
 * material adapter's `FXWorld.update` tick. Mirrors the behavior `delta-time` source.
 */
export const fxDeltaTime = defineNode({
  type: "delta-time",
  domain: "render",
  stage: "param",
  category: "source",
  inputs: {},
  outputs: { out: { type: "float" } },
  params: {},
  reads: ["u_deltaTime"],
  build: ({ target }) => ({ out: target.read("u_deltaTime") }),
});

/**
 * Normalized particle age, `clamp(age / lifetime, 0, 1)`. Shared across backends: it reads only
 * `PARTICLE_AGE`/`PARTICLE_LIFETIME`, which both the render and behavior particle targets expose.
 */
export const fxLifeRatio = defineNode({
  type: "life-ratio",
  domain: "shared",
  stage: "param",
  phase: "param",
  category: "source",
  inputs: {},
  outputs: { out: { type: "float" } },
  params: {},
  reads: ["PARTICLE_AGE", "PARTICLE_LIFETIME"],
  build: ({ target, fn }) => ({
    out: fn.call("saturate", fn.div(target.read("PARTICLE_AGE"), target.read("PARTICLE_LIFETIME"))),
  }),
});

/** The interpolated particle UV (`p_uv`) as a first-class vec2 source: fragment-only on a particle,
 *  either stage on a trail (a `width` tapering along it). */
export const fxUV = defineNode({
  type: "uv",
  domain: "render",
  stage: "param",
  category: "uv",
  inputs: {},
  outputs: { uv: { type: "vec2" } },
  params: {},
  reads: ["p_uv"],
  build: ({ target }) => ({ uv: target.read("p_uv") }),
});

/**
 * Distance from the camera. `"surface"` measures it to the point being shaded and is read in the
 * fragment stage only. `"particle"` measures it to the particle's center, one value a particle, in
 * either stage: `length(cameraPosition - position)` in the world, and through the view matrix in an
 * emitter-space emitter, whose scale the distance keeps.
 */
export const fxCameraDistance = defineNode({
  type: "camera-distance",
  domain: "render",
  stage: "param",
  category: "source",
  inputs: {},
  outputs: { out: { type: "float" } },
  params: {
    to: {
      kind: "structural",
      type: "enum",
      options: ["surface", "particle"],
      default: "surface",
    },
  },
  reads: (params) =>
    params["to"] === "particle"
      ? ["PARTICLE_POSITION", "cameraPosition", "viewMatrix"]
      : ["p_cameraDistance"],
  build: ({ params, target, fn }) => {
    if (params.to === "surface") {
      return { out: target.read("p_cameraDistance") };
    }
    const position = target.read("PARTICLE_POSITION");
    const toCamera =
      target.simulationSpace === "emitter"
        ? fn.swizzle(
            fn.mul(
              target.read("viewMatrix"),
              fn.construct(FX_VALUE_TYPES.vec4, position, fn.lit(1)),
            ),
            "xyz",
          )
        : fn.sub(target.read("cameraPosition"), position);
    return { out: fn.call("length", toCamera) };
  },
});

/**
 * The fragment's world-space position (the `worldPosition` builtin): on a VFX mesh the point of
 * its surface being shaded, on a particle or a trail the point of its quad or ribbon. Into the
 * object's own space through `inverse-world-matrix` + `transform-point`.
 */
export const fxSurfacePosition = defineNode({
  type: "surface-position",
  domain: "render",
  stage: "fragment",
  category: "source",
  inputs: {},
  outputs: { position: { type: "vec3" } },
  params: {},
  reads: ["worldPosition"],
  build: ({ target }) => ({ position: target.read("worldPosition") }),
});

/**
 * Which side of the surface the fragment shows: 1 on a front face, 0 on a back one (GLSL
 * `gl_FrontFacing`). The material is double-sided, so a back face is the inside of a closed mesh
 * seen through its open or transparent front - and `surface-normal` there is flipped toward the
 * camera, which this tells apart.
 */
export const fxFrontFacing = defineNode({
  type: "front-facing",
  domain: "render",
  stage: "fragment",
  category: "source",
  inputs: {},
  outputs: { out: { type: "float" } },
  params: {},
  build: ({ fn }) => ({
    out: fn.raw(FX_VALUE_TYPES.float, "glsl", "(gl_FrontFacing ? 1.0 : 0.0)", 1),
  }),
});

/** All render source node definitions. */
export const FX_RENDER_SOURCE_NODES: readonly FXNodeDefinition[] = [
  fxTime,
  fxDeltaTime,
  fxLifeRatio,
  fxUV,
  fxCameraDistance,
  fxSurfacePosition,
  fxFrontFacing,
];
