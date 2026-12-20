import {
  FX_NO_SURFACE_CONTACT,
  FX_SCENE_DEPTH_NO_PICK,
  FX_SCENE_DEPTH_PICK_MAX_TRIES,
} from "sparcoon/helpers";

import type { FXFunctionDef } from "./FXFunctions.Internal";
import {
  dotOperationsOf,
  fixedOperations,
  FX_CLAMP_WEIGHT,
  FX_CROSS_OPERATIONS,
  FX_SQRT_WEIGHT,
  FX_TEXTURE_FETCH_OPERATIONS,
} from "./FXOperationWeights.Internal";
import { FX_SEED_HASH_CALL_OPERATIONS } from "./noise/FXSeedHash.Internal";

/**
 * The functions reading the scene depth, each the GLSL helper of the same name
 * (FX_GLSL_SCENE_DEPTH_*). The depth reaches only the GPU
 * simulation: on the CPU, as where the GPU has no depth to read, there is no surface and every
 * pick misses.
 *
 * Each count follows the helper's GLSL line for line with `operationCount`'s prices: a matN by
 * vecN product N^2, a divide 2 a component, a select and a comparison 1.
 */

/** The numbers of tries a scene depth pick may make. */
export const FX_SCENE_DEPTH_PICK_TRIES = [1, 2, 4, FX_SCENE_DEPTH_PICK_MAX_TRIES] as const;
export type FXSceneDepthPickTries = (typeof FX_SCENE_DEPTH_PICK_TRIES)[number];

/** Whether a pick reads the surface's normal: to filter by it and to weigh by its texel's area. */
export type FXSceneDepthPickKind = "any" | "filtered";

/** The registry name of the `kind` scene depth pick making `tries` tries. */
export function sceneDepthPickName(
  kind: FXSceneDepthPickKind,
  tries: FXSceneDepthPickTries,
): string {
  return `${kind === "any" ? "sceneDepthPick" : "sceneDepthPickFiltered"}${tries.toString()}`;
}

const DOT3 = dotOperationsOf(3);
const LENGTH3 = DOT3 + FX_SQRT_WEIGHT;
const MAT4_BY_VEC4 = 16;
const DIVIDE = 2;

/** `fxSceneDepthAt`: the half texel, its far bound, the clamp, the scale and the fetch. */
const DEPTH_AT = 2 + 2 + 2 * FX_CLAMP_WEIGHT + 2 + FX_TEXTURE_FETCH_OPERATIONS;

/** `fxSceneDepthUnproject`: the view point to clip space, the product and the divide. */
const UNPROJECT = 3 + 3 + MAT4_BY_VEC4 + 3 * DIVIDE;

/** `fxSceneDepthPoint`. */
const POINT = DEPTH_AT + UNPROJECT;

/** `fxSceneDepthNormal`: four neighbours (offset, point, difference), their four lengths, the two
 *  choices, the view ray and its length, the gap test of each choice, the cross product, its length
 *  and check, the facing test and the divide. */
const NORMAL =
  4 * (2 + POINT + 3) +
  4 * DOT3 +
  2 * (1 + 3) +
  (UNPROJECT + 3 + DOT3) +
  2 * (DOT3 + 1 + DOT3 + 2 + 1) +
  1 +
  FX_CROSS_OPERATIONS +
  LENGTH3 +
  1 +
  DOT3 +
  3 +
  3 * DIVIDE;

/** `fxSceneDepthContact`: the projection and its checks, the view coordinate, the depth and its
 *  check, the point, the normal and its check, the distance and the thickness test. */
const CONTACT =
  1 + MAT4_BY_VEC4 + 7 + (2 * DIVIDE + 4) + DEPTH_AT + 1 + UNPROJECT + NORMAL + 1 + (3 + DOT3) + 6;

/** One try of `fxSceneDepthPick`: its salt, two draws, the depth, its check and the loop. */
const PICK_TRY = 3 + FX_SEED_HASH_CALL_OPERATIONS[2] + DEPTH_AT + 1 + 2;

/** One try of `fxSceneDepthPickFiltered`: its salt, three draws, the depth and its check, the
 *  point, the normal, the area check, the normal test, the area draw and the loop. */
const PICK_FILTERED_TRY =
  3 + FX_SEED_HASH_CALL_OPERATIONS[3] + DEPTH_AT + 1 + UNPROJECT + NORMAL + 1 + (DOT3 + 1) + 4 + 2;

/** `fxSceneDepthReferenceArea`: the near and middle points, the forward axis, the point at the
 *  distance and its view point, its two neighbours, and the area of their cross product. */
const REFERENCE_AREA =
  2 * UNPROJECT +
  3 +
  (DOT3 + FX_SQRT_WEIGHT + 3) +
  6 +
  MAT4_BY_VEC4 +
  (3 * DIVIDE + 6) +
  UNPROJECT +
  2 * (3 + UNPROJECT + 3) +
  FX_CROSS_OPERATIONS +
  LENGTH3;

/** The JS form of a packed function with no depth to read: component `component` of `values`. */
function noDepthJS(values: readonly number[]): (args: readonly string[]) => string {
  return (args) => `[${values.join(", ")}][${String(args[args.length - 1])}]`;
}

/** The scene depth's functions, for the registry. */
export function sceneDepthFunctionDefinitions(): FXFunctionDef[] {
  const definitions: FXFunctionDef[] = [
    {
      // The surface at a world-space point, as `vec4(normal, distance)`.
      name: "sceneDepthContact",
      signatures: [{ args: ["vec3", "float"], result: "vec4" }],
      operations: fixedOperations(CONTACT),
      standardOnly: true,
      packed: true,
      glslStandard: (args) => `fxSceneDepthContact(${args[0]}, ${args[1]})`,
      glslStandardHelper: "FX_GLSL_SCENE_DEPTH_CONTACT",
      js: noDepthJS(FX_NO_SURFACE_CONTACT),
    },
    {
      // The world point of a view point (coordinate and depth).
      name: "sceneDepthUnproject",
      signatures: [{ args: ["vec3"], result: "vec3" }],
      operations: fixedOperations(UNPROJECT),
      standardOnly: true,
      packed: true,
      glslStandard: (args) => `fxSceneDepthUnproject(${args[0]})`,
      glslStandardHelper: "FX_GLSL_SCENE_DEPTH_SURFACE",
      js: () => "0",
    },
    {
      // The normal and texel area at a view coordinate whose world point is the second argument.
      name: "sceneDepthNormal",
      signatures: [{ args: ["vec2", "vec3"], result: "vec4" }],
      operations: fixedOperations(NORMAL),
      standardOnly: true,
      packed: true,
      glslStandard: (args) => `fxSceneDepthNormal(${args[0]}, ${args[1]})`,
      glslStandardHelper: "FX_GLSL_SCENE_DEPTH_SURFACE",
      js: () => "0",
    },
    {
      // The texel area that evens picks out over the world's surfaces up to a distance.
      name: "sceneDepthReferenceArea",
      signatures: [{ args: ["float"], result: "float" }],
      operations: fixedOperations(REFERENCE_AREA),
      standardOnly: true,
      packed: true,
      glslStandard: (args) => `fxSceneDepthReferenceArea(${args[0]})`,
      glslStandardHelper: "FX_GLSL_SCENE_DEPTH_REFERENCE_AREA",
      js: () => "0",
    },
  ];
  for (const tries of FX_SCENE_DEPTH_PICK_TRIES) {
    definitions.push(
      {
        // A random view point on the scene, as `vec4(view, missed)`, from a seed and a salt.
        name: sceneDepthPickName("any", tries),
        signatures: [{ args: ["vec3", "float"], result: "vec4" }],
        operations: fixedOperations(1 + tries * PICK_TRY),
        standardOnly: true,
        packed: true,
        glslStandard: (args) => `fxSceneDepthPick(${args.join(", ")}, ${tries.toFixed(1)})`,
        glslStandardHelper: "FX_GLSL_SCENE_DEPTH_PICK",
        js: noDepthJS(FX_SCENE_DEPTH_NO_PICK),
      },
      {
        // The same, filtered by the normal's direction and weighed by the texel's area.
        name: sceneDepthPickName("filtered", tries),
        signatures: [{ args: ["vec3", "float", "vec3", "float", "float"], result: "vec4" }],
        operations: fixedOperations(1 + tries * PICK_FILTERED_TRY),
        standardOnly: true,
        packed: true,
        glslStandard: (args) => `fxSceneDepthPickFiltered(${args.join(", ")}, ${tries.toFixed(1)})`,
        glslStandardHelper: "FX_GLSL_SCENE_DEPTH_PICK_FILTERED",
        js: noDepthJS(FX_SCENE_DEPTH_NO_PICK),
      },
    );
  }
  return definitions;
}
