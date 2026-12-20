import type { FXExpr } from "../../core/ir/FXExpr";
import {
  FX_SCENE_DEPTH_PICK_TRIES,
  type FXSceneDepthPickTries,
  sceneDepthPickName,
} from "../../core/ir/FXSceneDepthFunctions.Internal";
import type { FXNodeDefinition } from "../../core/nodes/defineNode";
import { defineNode } from "../../core/nodes/defineNode";
import { FX_VALUE_TYPES } from "../../core/socket/FXValueType";
import {
  simulationToWorld,
  SPACE_READS,
  worldToSimulation,
} from "../../core/space/simulationSpace";
import { RANDOM_POINT_INPUTS, unitOrZero } from "./common";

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

/** Parses the structural `tries` enum; anything off the menu falls back to the default. */
function parseTries(raw: unknown): FXSceneDepthPickTries {
  return FX_SCENE_DEPTH_PICK_TRIES.find((tries) => String(tries) === String(raw)) ?? 4;
}

/** A normal test every normal passes: a cosine below any a unit normal reaches. */
const ANY_NORMAL_COSINE = -2;

/**
 * A random point of the opaque scene, and the normal there facing the camera, both in the
 * simulation space. Up to `tries` view coordinates are drawn until one lands on the scene. With
 * `normalFilter` the surface's normal must also be within `angle` degrees of `direction`. The
 * `surface` density thins surfaces closer than `referenceDistance` to the density of one facing
 * the camera at that distance, so points spread evenly over the world's surfaces up to it;
 * `screen` spreads them evenly over the view. Only the normal filter and the `surface` density
 * read the normal in each try. `missed` is 1 where no try found a point, as always in the CPU
 * simulation.
 */
export const fxRandomDepthPoint = defineNode({
  type: "random-depth-point",
  domain: "behavior",
  phase: "spawn",
  category: "spawn",
  inputs: {
    ...RANDOM_POINT_INPUTS,
    direction: { type: "vec3", value: [0, 1, 0] },
    angle: { type: "float", value: 45, min: 0, max: 180, step: 5 },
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
    normalFilter: { kind: "structural", type: "flag", default: false },
    tries: {
      kind: "structural",
      type: "enum",
      options: FX_SCENE_DEPTH_PICK_TRIES.map(String),
      default: "4",
    },
  },
  readsSceneDepth: true,
  reads: SPACE_READS,
  build: ({ inputs, params, target, local, fn }) => {
    const space = { target, local, fn };
    const tries = parseTries(params.tries);
    const seed = fn.coerceNumeric(inputs["seed"], VEC3);
    const evenOverSurfaces = params.density !== "screen";
    const filtersNormal = params.normalFilter;
    const pick = ((): FXExpr => {
      if (!evenOverSurfaces && !filtersNormal) {
        return fn.call(sceneDepthPickName("any", tries), seed, inputs["salt"]);
      }
      return fn.call(
        sceneDepthPickName("filtered", tries),
        seed,
        inputs["salt"],
        filtersNormal
          ? unitOrZero(
              simulationToWorld(inputs["direction"], "direction", space),
              "dp_direction",
              local,
              fn,
            )
          : fn.litVec(0, 1, 0),
        filtersNormal
          ? fn.call("cos", fn.mul(inputs["angle"], fn.lit(Math.PI / 180)))
          : fn.lit(ANY_NORMAL_COSINE),
        evenOverSurfaces
          ? fn.call("sceneDepthReferenceArea", inputs["referenceDistance"])
          : fn.lit(0),
      );
    })();
    const view = local("dp_pick", pick);
    const point = local("dp_point", fn.call("sceneDepthUnproject", fn.swizzle(view, "xyz")));
    return {
      position: worldToSimulation(point, "point", space),
      normal: worldToSimulation(
        fn.swizzle(fn.call("sceneDepthNormal", fn.swizzle(view, "xy"), point), "xyz"),
        "normal",
        space,
      ),
      missed: fn.swizzle(view, "w"),
    };
  },
});

export const FX_BEHAVIOR_SCENE_DEPTH_NODES: readonly FXNodeDefinition[] = [
  fxSceneDepthSample,
  fxRandomDepthPoint,
];
