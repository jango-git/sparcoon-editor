import {
  FX_BONE_TEXELS,
  FX_OBJECT_FRAME,
  FX_OBJECT_MOTION,
  FX_OBJECT_NORMAL_FRAME,
  FX_OBJECT_PREVIOUS_FRAME,
  FX_SURFACE_CORNERS,
  FX_SURFACE_HEADER_TEXELS,
  FX_SURFACE_PICK,
  FX_SURFACE_TEXELS_PER_TRIANGLE,
} from "sparcoon";
import { FX_NO_SURFACE_CONTACT } from "sparcoon/helpers";

import type { FXExpr } from "../../core/ir/FXExpr";
import { FX_SURFACE_READERS } from "../../core/ir/FXSurfaceReaders";
import { seedHashFunctionName } from "../../core/ir/noise/FXSeedHash.Internal";
import type { FXExprBuilderApi, FXNodeDefinition } from "../../core/nodes/defineNode";
import { defineNode } from "../../core/nodes/defineNode";
import type { FXVertexAttribute } from "../../core/nodes/vertexAttributes";
import {
  FX_VALUE_TYPES,
  FX_VECTOR_COMPONENTS,
  type FXValueType,
  resolveValueType,
} from "../../core/socket/FXValueType";
import {
  VELOCITY_SPACE_READS,
  worldToSimulation,
  worldVelocityToSimulation,
} from "../../core/space/simulationSpace";
import { RANDOM_POINT_INPUTS, unitOrZero } from "./common";

/**
 * Standard-library behavior nodes sampling a content-library asset, which the app supplies by its
 * name - a mesh's surface as a shape, the surface of a mesh or skinned mesh of the scene, a
 * volume's 3D texture.
 */

const VEC3 = FX_VALUE_TYPES.vec3;
const VEC4 = FX_VALUE_TYPES.vec4;
const MAT3 = FX_VALUE_TYPES.mat3;
const MAT4 = FX_VALUE_TYPES.mat4;

/** One value per corner of a triangle. */
type FXCorners = readonly [FXExpr, FXExpr, FXExpr];

type FXCorner = 0 | 1 | 2;

function eachCorner(value: (corner: FXCorner) => FXExpr): FXCorners {
  return [value(0), value(1), value(2)];
}

/** A point every random-mesh-point node draws: a triangle of the table, and the weights of its
 *  corners. */
interface FXSurfacePoint {
  /** The attribute `name` of the triangle's three vertices. */
  readonly corners: (name: string, type: FXValueType) => FXCorners;
  /** `values` (one per corner) blended by the point's weights. */
  readonly blend: (values: FXCorners) => FXExpr;
}

/**
 * The point of the surface `table` that `seed` and `salt` draw: a triangle from the table's alias
 * columns (a uniform column, then a coin against its probability), and the point inside it from two
 * draws folded back into the triangle - the four draws are the components of one hash of the seed.
 */
function surfacePoint(
  table: FXExpr,
  inputs: { readonly seed: FXExpr; readonly salt: FXExpr },
  local: (hint: string, expr: FXExpr) => FXExpr,
  fn: FXExprBuilderApi,
): FXSurfacePoint {
  // A float id reaches here as is: the target-input default skips the socket's coercion.
  const seed = fn.coerceNumeric(inputs.seed, FX_VALUE_TYPES.vec3);
  const draws = local("mp_draws", fn.call(seedHashFunctionName(4), seed, inputs.salt));
  const fetch = (index: FXExpr): FXExpr => fn.call("meshFetch", table, index);
  const texelOf = (triangle: FXExpr, offset: number): FXExpr =>
    fn.add(
      fn.mul(triangle, fn.lit(FX_SURFACE_TEXELS_PER_TRIANGLE)),
      fn.lit(FX_SURFACE_HEADER_TEXELS + offset),
    );

  const count = local("mp_count", fn.swizzle(fetch(fn.lit(0)), "x"));
  const column = local(
    "mp_column",
    fn.call(
      "min",
      fn.call("floor", fn.mul(fn.swizzle(draws, "x"), count)),
      fn.sub(count, fn.lit(1)),
    ),
  );
  const pick = local("mp_pick", fn.swizzle(fetch(texelOf(column, FX_SURFACE_PICK)), "xy"));
  // 1 keeps the column's own triangle, 0 takes its alias.
  const keep = fn.call("step", fn.swizzle(draws, "y"), fn.swizzle(pick, "x"));
  const triangle = local("mp_triangle", fn.call("mix", fn.swizzle(pick, "y"), column, keep));
  const vertices = local(
    "mp_vertices",
    fn.swizzle(fetch(texelOf(triangle, FX_SURFACE_CORNERS)), "xyz"),
  );

  // Two draws in the unit square, the half past the diagonal folded back onto the triangle.
  const first = local("mp_u", fn.swizzle(draws, "z"));
  const second = local("mp_v", fn.swizzle(draws, "w"));
  const fold = local("mp_fold", fn.call("step", fn.lit(1), fn.add(first, second)));
  const unfold = (value: FXExpr): FXExpr =>
    fn.add(value, fn.mul(fold, fn.sub(fn.lit(1), fn.mul(fn.lit(2), value))));
  const weightB = local("mp_wb", unfold(first));
  const weightC = local("mp_wc", unfold(second));
  const weightA = local("mp_wa", fn.sub(fn.sub(fn.lit(1), weightB), weightC));

  return {
    corners: (name, type) =>
      eachCorner((corner) =>
        fn.call(
          FX_SURFACE_READERS.vertex,
          table,
          fn.swizzle(vertices, FX_VECTOR_COMPONENTS[corner]),
          fn.ref("attribute", name, type),
        ),
      ),
    blend: ([a, b, c]) =>
      fn.add(fn.add(fn.mul(a, weightA), fn.mul(b, weightB)), fn.mul(c, weightC)),
  };
}

/** The outputs of the vertex attributes `declared` on a node: each as it is at `point`, zero with no
 *  mesh picked. */
function vertexAttributeOutputs(
  declared: readonly FXVertexAttribute[],
  point: FXSurfacePoint | undefined,
  fn: FXExprBuilderApi,
): Record<string, FXExpr> {
  return Object.fromEntries(
    declared.map(({ name, type }) => {
      const valueType = resolveValueType(type);
      return [
        name,
        point === undefined
          ? fn.coerceNumeric(fn.lit(0), valueType)
          : point.blend(point.corners(name, valueType)),
      ];
    }),
  );
}

/**
 * A random point uniform by area on the surface of a mesh asset, with the mesh's normal there
 * (interpolated across the triangle, normalized), both in the mesh's own space. The point is a
 * function of `seed` and `salt`, as the Hash node's value is: the same pair gives the same point in
 * either phase, in any emitter, on either backend. The seed defaults to the particle's, so a
 * particle keeps one point in the update too; a seed that changes with time draws a new one. The
 * vertex attributes declared on the node come interpolated across the triangle, as they are stored.
 * The mesh is read into surface tables by the runtime when the emitter is built (sparcoon's
 * `surfaceTableLayout.ts`). With no mesh picked every particle sits at the origin.
 */
export const fxRandomMeshPoint = defineNode({
  type: "random-mesh-point",
  domain: "behavior",
  phase: "spawn",
  phaseFlexible: true,
  category: "spawn",
  inputs: RANDOM_POINT_INPUTS,
  outputs: { position: { type: "vec3" }, normal: { type: "vec3" } },
  params: {},
  assets: { mesh: "mesh" },
  vertexAttributesOf: "mesh",
  build: ({ inputs, assets, attributes, local, fn }) => {
    const table = assets["mesh"];
    if (table === undefined) {
      return {
        position: fn.litVec(0, 0, 0),
        normal: fn.litVec(0, 1, 0),
        ...vertexAttributeOutputs(attributes, undefined, fn),
      };
    }
    const point = surfacePoint(table, inputs, local, fn);
    return {
      position: point.blend(point.corners("position", VEC3)),
      normal: fn.call("normalize", point.blend(point.corners("normal", VEC3))),
      ...vertexAttributeOutputs(attributes, point, fn),
    };
  },
});

/** The object entries of a surface on a mesh of the scene (see `surfaceTableLayout.ts`). */
interface FXObjectFrames {
  /** The object's frame: a mesh's world matrix, a skinned mesh's bind matrix. */
  readonly frame: FXExpr;
  /** The frame at the previous pose. */
  readonly previousFrame: FXExpr;
  /** A mesh's normal frame, which takes its normals into the world at any length. */
  readonly normalFrame: () => FXExpr;
  /** 1 over the time from the previous pose to this one, 0 while the object holds still. */
  readonly motion: FXExpr;
}

/** The object entries of the surface `table`. */
function objectFrames(
  table: FXExpr,
  local: (hint: string, expr: FXExpr) => FXExpr,
  fn: FXExprBuilderApi,
): FXObjectFrames {
  const entry = (reader: string, index: number): FXExpr => fn.call(reader, table, fn.lit(index));
  const matrix = (hint: string, reader: string, first: number): FXExpr =>
    local(hint, fn.construct(MAT4, ...[0, 1, 2, 3].map((column) => entry(reader, first + column))));
  const normalColumn = (column: number): FXExpr =>
    fn.swizzle(entry(FX_SURFACE_READERS.entry, FX_OBJECT_NORMAL_FRAME + column), "xyz");
  return {
    frame: matrix("ob_frame", FX_SURFACE_READERS.entry, FX_OBJECT_FRAME),
    previousFrame: matrix(
      "ob_previousFrame",
      FX_SURFACE_READERS.previousEntry,
      FX_OBJECT_PREVIOUS_FRAME,
    ),
    normalFrame: () =>
      local(
        "ob_normalFrame",
        fn.construct(MAT3, normalColumn(0), normalColumn(1), normalColumn(2)),
      ),
    motion: fn.swizzle(entry(FX_SURFACE_READERS.previousEntry, FX_OBJECT_MOTION), "x"),
  };
}

/** `vector` (`w` 1 for a point, 0 for a direction) through the mat4 `matrix`. */
function through(matrix: FXExpr, vector: FXExpr, w: number, fn: FXExprBuilderApi): FXExpr {
  return fn.swizzle(fn.mul(matrix, fn.construct(VEC4, vector, fn.lit(w))), "xyz");
}

/** The outputs of a mesh of the scene with none picked: every particle at the origin, still. */
function noObjectPoint(fn: FXExprBuilderApi): Record<string, FXExpr> {
  return {
    position: fn.litVec(0, 0, 0),
    normal: fn.litVec(0, 1, 0),
    velocity: fn.litVec(0, 0, 0),
  };
}

/**
 * The world-space outputs of a node sampling a mesh of the scene, in the simulation space: the
 * velocity against the space itself where the point is, so a mesh that moves with an emitter-space
 * emitter gives its particles no velocity of that move a second time.
 */
function objectPointInSimulationSpace(
  outputs: { position: FXExpr; normal: FXExpr; velocity: FXExpr },
  space: Parameters<typeof worldToSimulation>[2],
): Record<string, FXExpr> {
  const position = space.local(
    "ob_simulationPosition",
    worldToSimulation(outputs.position, "point", space),
  );
  return {
    position,
    normal: worldToSimulation(outputs.normal, "normal", space),
    velocity: worldVelocityToSimulation(outputs.velocity, position, space),
  };
}

/** The outputs every node sampling a mesh of the scene gives. */
const OBJECT_POINT_OUTPUTS = {
  position: { type: "vec3" },
  normal: { type: "vec3" },
  velocity: { type: "vec3" },
} as const;

/**
 * Random Mesh Point on a mesh of the scene, in the world: the point taken through the mesh's world
 * matrix and the normal through its normal frame, as three draws the mesh. Its velocity is how far
 * the point moved from the previous pose of the mesh to this one, over the time between them: zero
 * while the mesh holds still or has one pose yet.
 */
export const fxRandomSceneMeshPoint = defineNode({
  type: "random-scene-mesh-point",
  domain: "behavior",
  phase: "spawn",
  phaseFlexible: true,
  category: "spawn",
  inputs: RANDOM_POINT_INPUTS,
  outputs: OBJECT_POINT_OUTPUTS,
  params: {},
  assets: { mesh: "sceneMesh" },
  vertexAttributesOf: "mesh",
  reads: VELOCITY_SPACE_READS,
  build: ({ inputs, assets, attributes, target, local, fn }) => {
    const table = assets["mesh"];
    if (table === undefined) {
      return { ...noObjectPoint(fn), ...vertexAttributeOutputs(attributes, undefined, fn) };
    }
    const point = surfacePoint(table, inputs, local, fn);
    const object = objectFrames(table, local, fn);
    const shape = local("ob_point", point.blend(point.corners("position", VEC3)));
    const position = local("ob_position", through(object.frame, shape, 1, fn));
    return {
      ...objectPointInSimulationSpace(
        {
          position,
          normal: fn.call(
            "normalize",
            fn.mul(object.normalFrame(), point.blend(point.corners("normal", VEC3))),
          ),
          velocity: fn.mul(
            fn.sub(position, through(object.previousFrame, shape, 1, fn)),
            object.motion,
          ),
        },
        { target, local, fn },
      ),
      ...vertexAttributeOutputs(attributes, point, fn),
    };
  },
});

/**
 * Random Mesh Point on a skinned mesh of the scene, in its pose, in the world: each corner of the
 * triangle skinned as three skins a vertex (its four bones' matrices weighted, after the mesh's
 * bind matrix), position and normal alike. The bone matrices are the runtime's copy of the
 * skeleton's, which holds what the bind mode and a skeleton without a pose add. Its velocity is
 * how far the point moved from the previous pose to this one, over the time between them, the
 * mesh's own move included: zero while the mesh holds still or has one pose yet.
 */
export const fxRandomSkinnedMeshPoint = defineNode({
  type: "random-skinned-mesh-point",
  domain: "behavior",
  phase: "spawn",
  phaseFlexible: true,
  category: "spawn",
  inputs: RANDOM_POINT_INPUTS,
  outputs: OBJECT_POINT_OUTPUTS,
  params: {},
  assets: { mesh: "skinnedMesh" },
  vertexAttributesOf: "mesh",
  reads: VELOCITY_SPACE_READS,
  build: ({ inputs, assets, attributes, target, local, fn }) => {
    const table = assets["mesh"];
    if (table === undefined) {
      return { ...noObjectPoint(fn), ...vertexAttributeOutputs(attributes, undefined, fn) };
    }
    const point = surfacePoint(table, inputs, local, fn);
    const object = objectFrames(table, local, fn);
    const positions = point.corners("position", VEC3);
    const normals = point.corners("normal", VEC3);
    const boneIndices = point.corners("skinIndex", VEC4);
    const boneWeights = point.corners("skinWeight", VEC4);
    const skinCorner = (
      corner: FXCorner,
    ): { position: FXExpr; normal: FXExpr; previousPosition: FXExpr } => {
      const bones = local(`sk_bones${String(corner)}`, boneIndices[corner]);
      const weights = local(`sk_weights${String(corner)}`, boneWeights[corner]);
      /** The corner's bones' matrices of the pose `reader` reads, weighted. */
      const skinMatrix = (hint: string, reader: string): FXExpr =>
        local(
          `${hint}${String(corner)}`,
          fn.construct(
            MAT4,
            ...[0, 1, 2, 3].map((column) =>
              FX_VECTOR_COMPONENTS.map((slot) =>
                fn.mul(
                  fn.call(
                    reader,
                    table,
                    fn.add(fn.mul(fn.swizzle(bones, slot), fn.lit(FX_BONE_TEXELS)), fn.lit(column)),
                  ),
                  fn.swizzle(weights, slot),
                ),
              ).reduce((sum, term) => fn.add(sum, term)),
            ),
          ),
        );
      /** `vector` (`w` 1 for a point, 0 for a direction) through the bind matrix `frame`, then
       *  the bones `skin`. */
      const pose = (vector: FXExpr, w: number, skin: FXExpr, frame: FXExpr): FXExpr =>
        through(skin, through(frame, vector, w, fn), w, fn);
      const skin = skinMatrix("sk_skin", FX_SURFACE_READERS.bone);
      return {
        position: pose(positions[corner], 1, skin, object.frame),
        normal: pose(normals[corner], 0, skin, object.frame),
        previousPosition: pose(
          positions[corner],
          1,
          skinMatrix("sk_skinPrevious", FX_SURFACE_READERS.previousBone),
          object.previousFrame,
        ),
      };
    };
    const skinned = [skinCorner(0), skinCorner(1), skinCorner(2)] as const;
    const blended = (field: "position" | "normal"): FXExpr =>
      point.blend(eachCorner((corner) => skinned[corner][field]));
    return {
      ...objectPointInSimulationSpace(
        {
          position: blended("position"),
          normal: fn.call("normalize", blended("normal")),
          velocity: fn.mul(
            point.blend(
              eachCorner((corner) =>
                fn.sub(skinned[corner].position, skinned[corner].previousPosition),
              ),
            ),
            object.motion,
          ),
        },
        { target, local, fn },
      ),
      ...vertexAttributeOutputs(attributes, point, fn),
    };
  },
});

/** The tetrahedron the SDF is sampled on around a point - each corner is a texel off on every axis.
 *  The four corners' outer products sum to 4 times the identity, which the gradient divides out. */
const TETRAHEDRON = [
  [1, -1, -1],
  [-1, -1, 1],
  [-1, 1, -1],
  [1, 1, 1],
] as const;

/**
 * The signed distance from `position` to the surface a volume asset (an SDF, an R8 3D texture)
 * holds, and the outward normal there. The volume fills the box from `boxMin` to `boxMax`, in the
 * space `position` is in, and a texel's value `v` (its byte over 255) is the distance
 * `v * scale + bias`. Picking a volume sets the four from its bake. Outside the box the distance
 * grows by the distance to the box, and the normal is the one at its nearest point.
 *
 * The distance and normal come from four fetches on a tetrahedron one texel across - the mean of
 * the four, and their gradient. With no volume picked the surface is infinitely far.
 */
export const fxSdfSample = defineNode({
  type: "sdf-sample",
  domain: "behavior",
  phase: "update",
  phaseFlexible: true,
  category: "force",
  inputs: {
    position: { type: "vec3", default: { targetInput: "PARTICLE_POSITION" } },
    boxMin: { type: "vec3", value: [-1, -1, -1] },
    boxMax: { type: "vec3", value: [1, 1, 1] },
    scale: { type: "float", value: 1, step: 0.01 },
    bias: { type: "float", value: 0, step: 0.01 },
  },
  outputs: { distance: { type: "float" }, normal: { type: "vec3" } },
  params: {},
  assets: { volume: "volume" },
  build: ({ inputs, assets, local, fn }) => {
    const volume = assets["volume"];
    if (volume === undefined) {
      const [x, y, z, distance] = FX_NO_SURFACE_CONTACT;
      return { distance: fn.lit(distance), normal: fn.litVec(x, y, z) };
    }
    const position = inputs["position"];
    const boxMin = inputs["boxMin"];
    const extent = local("sd_extent", fn.sub(inputs["boxMax"], boxMin));
    const nearest = local("sd_near", fn.call("clamp", position, boxMin, inputs["boxMax"]));
    const uvw = local("sd_uvw", fn.div(fn.sub(nearest, boxMin), extent));
    const texel = local("sd_texel", fn.div(fn.litVec(1, 1, 1), fn.call("volumeSize", volume)));
    const samples = TETRAHEDRON.map((corner, i) =>
      local(
        `sd_f${String(i)}`,
        fn.call("volumeFetch", volume, fn.add(uvw, fn.mul(texel, fn.litVec(...corner)))),
      ),
    );
    // The samples summed with signs `signs` (each 1 or -1).
    const sum = (signs: readonly number[]): FXExpr =>
      samples.reduce<FXExpr | undefined>((total, sample, i) => {
        const positive = signs[i] === 1;
        if (total === undefined) {
          return positive ? sample : fn.neg(sample);
        }
        return positive ? fn.add(total, sample) : fn.sub(total, sample);
      }, undefined) as FXExpr;
    const value = fn.mul(sum([1, 1, 1, 1]), fn.lit(0.25));
    // d(value)/d(uvw), per axis over the texel the tetrahedron spans on it.
    const gradient = fn.div(
      fn.construct(
        VEC3,
        ...[0, 1, 2].map((axis) => sum(TETRAHEDRON.map((corner) => corner[axis] as number))),
      ),
      fn.mul(texel, fn.lit(4)),
    );
    const scale = inputs["scale"];
    // The distance's gradient in the box's space - through `scale`, and the box's extent per axis.
    const normal = unitOrZero(fn.div(fn.mul(gradient, scale), extent), "sd_n", local, fn);
    const outside = fn.call("length", fn.sub(position, nearest));
    return {
      distance: fn.add(fn.add(fn.mul(value, scale), inputs["bias"]), outside),
      normal,
    };
  },
});

export const FX_BEHAVIOR_ASSET_NODES: readonly FXNodeDefinition[] = [
  fxRandomMeshPoint,
  fxRandomSceneMeshPoint,
  fxRandomSkinnedMeshPoint,
  fxSdfSample,
];
