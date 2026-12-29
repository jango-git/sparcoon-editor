import { seedHashFunctionName } from "../../core/ir/noise/FXSeedHash.Internal";
import type { FXNodeDefinition } from "../../core/nodes/defineNode";
import { defineNode } from "../../core/nodes/defineNode";
import { FX_VALUE_TYPES } from "../../core/socket/FXValueType";
import {
  simulationToWorld,
  SPACE_READS,
  worldToSimulation,
} from "../../core/space/simulationSpace";
import { RANDOM_POINT_INPUTS } from "./common";

/**
 * Standard-library behavior nodes reading the depth of the opaque scene the emitter's camera sees
 * (see `fxSetCameraDepth`), the frame before. The depth reaches only the GPU simulation.
 */

const VEC3 = FX_VALUE_TYPES.vec3;

/**
 * The signed distance from `position` to the opaque scene, and the normal there, both in world
 * space. The surface is the one in front of or around the point along the view: a point more than
 * `thickness` behind it is behind an occluder, and finds none, as does a point off screen or behind
 * the camera. Simulated on the CPU, it finds no surface.
 */
export const fxSceneDepthSample = defineNode({
  type: "scene-depth-sample",
  domain: "behavior",
  phase: "update",
  phaseFlexible: true,
  category: "force",
  inputs: {
    position: { type: "vec3", default: { targetInput: "PARTICLE_POSITION" } },
    thickness: { type: "float", value: 0.5, min: 0, step: 0.05 },
  },
  outputs: { distance: { type: "float" }, normal: { type: "vec3" } },
  params: {},
  readsSceneDepth: true,
  reads: SPACE_READS,
  build: ({ inputs, target, local, fn }) => {
    const space = { target, local, fn };
    const contact = local(
      "dc",
      fn.call(
        "sceneDepthContact",
        simulationToWorld(inputs["position"], "point", space),
        inputs["thickness"],
      ),
    );
    return {
      distance: fn.swizzle(contact, "w"),
      normal: worldToSimulation(fn.swizzle(contact, "xyz"), "normal", space),
    };
  },
});

/** How Random Depth Point spreads its points: evenly over the world's surfaces, or over the view. */
const DEPTH_POINT_DENSITIES = ["surface", "screen"] as const;

/**
 * A random point of the opaque scene, and the normal there facing the camera, both in the
 * simulation space. One point of the view is drawn. The `surface` density thins surfaces closer
 * than `referenceDistance` to the density of one facing the camera at that distance, so points
 * spread evenly over the world's surfaces up to it; `screen` spreads them evenly over the view.
 * `missed` is 1 where the draw found no point or was thinned out, as always in the CPU simulation.
 */
export const fxRandomDepthPoint = defineNode({
  type: "random-depth-point",
  domain: "behavior",
  phase: "spawn",
  category: "spawn",
  inputs: {
    ...RANDOM_POINT_INPUTS,
    referenceDistance: { type: "float", value: 10, min: 0, step: 1 },
  },
  outputs: { position: { type: "vec3" }, normal: { type: "vec3" }, missed: { type: "float" } },
  params: {
    density: {
      kind: "structural",
      type: "enum",
      options: DEPTH_POINT_DENSITIES,
      default: "surface",
    },
  },
  readsSceneDepth: true,
  reads: SPACE_READS,
  build: ({ inputs, params, target, local, fn }) => {
    const space = { target, local, fn };
    const seed = fn.coerceNumeric(inputs["seed"], VEC3);
    const evenOverSurfaces = params.density !== "screen";
    const draws = local(
      "dp_draws",
      fn.call(seedHashFunctionName(evenOverSurfaces ? 3 : 2), seed, inputs["salt"]),
    );
    const view = evenOverSurfaces ? fn.swizzle(draws, "xy") : draws;
    const depth = local("dp_depth", fn.call("sceneDepthAt", view));
    const point = local(
      "dp_point",
      fn.call("sceneDepthUnproject", fn.construct(VEC3, view, depth)),
    );
    const hasNoSurface = fn.ge(depth, fn.lit(1));
    const surface = local(
      "dp_surface",
      fn.select(hasNoSurface, fn.litVec(0, 0, 0, 0), fn.call("sceneDepthNormal", view, point)),
    );
    // A texel without a surface has no area, so every draw thins it out.
    const thinned = evenOverSurfaces
      ? fn.select(
          fn.ge(
            fn.mul(
              fn.swizzle(draws, "z"),
              local("dp_area", fn.call("sceneDepthReferenceArea", inputs["referenceDistance"])),
            ),
            fn.swizzle(surface, "w"),
          ),
          fn.lit(1),
          fn.lit(0),
        )
      : fn.lit(0);
    return {
      position: worldToSimulation(point, "point", space),
      normal: worldToSimulation(fn.swizzle(surface, "xyz"), "normal", space),
      missed: fn.select(hasNoSurface, fn.lit(1), thinned),
    };
  },
});

export const FX_BEHAVIOR_SCENE_DEPTH_NODES: readonly FXNodeDefinition[] = [
  fxSceneDepthSample,
  fxRandomDepthPoint,
];
