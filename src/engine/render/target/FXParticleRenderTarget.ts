import type { FXParticleReads, FXSurfaceReads } from "sparcoon";
import {
  type FXGLSLRenderTier,
  fxGraphUniformAllowance,
  fxGraphVaryingAllowance,
  fxPackedShape,
  packedVectors,
} from "sparcoon/editor";

import type { FXEmitterSimulation } from "../../core/emitterSimulation";
import { carriedAttributes, FX_STORED_SEED, storesSeed } from "../../core/emitterSimulation";
import { construct, lit, litVec, mul, ref, swizzle } from "../../core/ir/FXExprBuilder";
import type { FXAttributeRequest } from "../../core/socket/FXAttribute";
import { canonicalAttributeSuffix } from "../../core/socket/FXAttribute";
import { FX_RANDOM_SEED_INPUT } from "../../core/socket/FXReadableBuiltins";
import type { FXValueType } from "../../core/socket/FXValueType";
import { FX_VALUE_TYPES } from "../../core/socket/FXValueType";
import {
  FX_SIMULATION_MATRIX_INPUT,
  FX_SIMULATION_MOTION_INPUT,
} from "../../core/space/simulationSpace";
import { FXShaderStage } from "../FXShaderStage";
import type {
  FXInputRate,
  FXShadowOutput,
  FXTarget,
  FXTargetInput,
  FXTargetOutput,
} from "./FXTarget";

const FLOAT = FX_VALUE_TYPES.float;
const VEC2 = FX_VALUE_TYPES.vec2;
const VEC3 = FX_VALUE_TYPES.vec3;
const VEC4 = FX_VALUE_TYPES.vec4;
const MAT4 = FX_VALUE_TYPES.mat4;

const BOTH_STAGES: readonly FXShaderStage[] = [FXShaderStage.VERTEX, FXShaderStage.FRAGMENT];

/** The core per-particle builtins the particle shaders expose, backed by the two split-buffer
 *  varyings (`p_position`, `p_lifecycle`) via `FX_CORE_PARTICLE_DEFINES`. Velocity, scale,
 *  rotation etc. are ordinary user-declared attributes, not target builtins. */
const PARTICLE_BUILTINS: readonly FXTargetInput[] = [
  { name: "PARTICLE_POSITION_X", type: FLOAT, stages: BOTH_STAGES, rate: "primitive" },
  { name: "PARTICLE_POSITION_Y", type: FLOAT, stages: BOTH_STAGES, rate: "primitive" },
  { name: "PARTICLE_POSITION_Z", type: FLOAT, stages: BOTH_STAGES, rate: "primitive" },
  // A `vec3` (the `p_position` varying).
  { name: "PARTICLE_POSITION", type: VEC3, stages: BOTH_STAGES, rate: "primitive" },
  { name: "PARTICLE_AGE", type: FLOAT, stages: BOTH_STAGES, rate: "primitive" },
  { name: "PARTICLE_LIFETIME", type: FLOAT, stages: BOTH_STAGES, rate: "primitive" },
  { name: "PARTICLE_ID", type: FLOAT, stages: BOTH_STAGES, rate: "primitive" },
  // What a random seeds from by default: a particle's id (the runtime defines it as PARTICLE_ID).
  // A VFX mesh, with no particles, has its own seed under the same name (see MESH_BUILTINS).
  { name: FX_RANDOM_SEED_INPUT, type: FLOAT, stages: BOTH_STAGES, rate: "primitive" },
  {
    name: "p_uv",
    type: VEC2,
    stages: [FXShaderStage.FRAGMENT],
    rate: "vertex",
    mediumPrecision: true,
  },
  /** Surface frame + position in the simulation space, built by the runtime from the particle
   *  transform: geometryNormal (surface normal), geometryTangent (u-axis tangent, spans the TBN
   *  with the normal), worldPosition (fragment position, for fresnel / view-direction). */
  {
    name: "geometryNormal",
    type: VEC3,
    stages: [FXShaderStage.FRAGMENT],
    rate: "fragment",
    mediumPrecision: true,
  },
  {
    name: "geometryTangent",
    type: VEC3,
    stages: [FXShaderStage.FRAGMENT],
    rate: "fragment",
    mediumPrecision: true,
  },
  { name: "worldPosition", type: VEC3, stages: [FXShaderStage.FRAGMENT], rate: "fragment" },
  { name: "u_time", type: FLOAT, stages: BOTH_STAGES, rate: "frame" },
  // Time elapsed since the previous frame (seconds), updated per frame likewise.
  { name: "u_deltaTime", type: FLOAT, stages: BOTH_STAGES, rate: "frame" },
  /** Distance from the camera to the shaded point, computed per vertex and interpolated. */
  { name: "p_cameraDistance", type: FLOAT, stages: [FXShaderStage.FRAGMENT], rate: "vertex" },
  { name: "modelMatrix", type: MAT4, stages: BOTH_STAGES, rate: "frame" },
  /** The simulation space into the world (the identity but in an emitter-space emitter). */
  { name: FX_SIMULATION_MATRIX_INPUT, type: MAT4, stages: BOTH_STAGES, rate: "frame" },
  /** How the simulation space moves through the world (zero but in an emitter-space emitter). */
  { name: FX_SIMULATION_MOTION_INPUT, type: MAT4, stages: BOTH_STAGES, rate: "frame" },
  // Three declares and updates `viewMatrix` in both prefixes (BOTH_STAGES also keeps a
  // stage-flexible reader like `look-at-camera` from failing the nominal-stage read check).
  { name: "viewMatrix", type: MAT4, stages: BOTH_STAGES, rate: "view" },
  // Three declares `cameraPosition` in both prefixes; feeds billboards and fresnel.
  { name: "cameraPosition", type: VEC3, stages: BOTH_STAGES, rate: "view" },
  // The emitter/mesh's linear/angular velocity in the simulation space, pushed by
  // FXEmitter/FXEffect each tick. Unprefixed: a domain-shared builtin, also exposed by the
  // behavior target, not a render-local uniform.
  { name: "objectVelocity", type: VEC3, stages: BOTH_STAGES, rate: "frame" },
  { name: "objectAngularVelocity", type: VEC3, stages: BOTH_STAGES, rate: "frame" },
  // The quality level drawn at, its index in sparcoon's FX_QUALITY_LEVELS. The behavior target
  // exposes it under the same name, so one node reads it in either domain.
  { name: "u_quality", type: FLOAT, stages: BOTH_STAGES, rate: "frame", mediumPrecision: true },
];

export function attributeVaryingName(name: string): string {
  return `p_fx_${name}`;
}

/** The particle builtins backed by the core `position` buffer, and by the `lifecycle` one. */
const POSITION_INPUTS: ReadonlySet<string> = new Set([
  "PARTICLE_POSITION",
  "PARTICLE_POSITION_X",
  "PARTICLE_POSITION_Y",
  "PARTICLE_POSITION_Z",
]);
const LIFECYCLE_INPUTS: ReadonlySet<string> = new Set([
  "PARTICLE_AGE",
  "PARTICLE_LIFETIME",
  "PARTICLE_ID",
  FX_RANDOM_SEED_INPUT,
]);
const ATTRIBUTE_INPUT_PREFIX = attributeVaryingName("");

/**
 * What a stage reading the particle or trail target inputs `targetReads` (see
 * `FXCompiledStage.targetReads`) reads of each particle - the artifact's `particleReads`, from
 * which the runtime declares the attributes and varyings the stage needs. Every other input (the
 * camera, `p_uv`, the clock) is the runtime's own, not particle state.
 */
export function particleReadsOf(targetReads: readonly string[]): FXParticleReads {
  return {
    position: targetReads.some((name) => POSITION_INPUTS.has(name)),
    lifecycle: targetReads.some((name) => LIFECYCLE_INPUTS.has(name)),
    attributes: targetReads
      .filter((name) => name.startsWith(ATTRIBUTE_INPUT_PREFIX))
      .map((name) => name.slice(ATTRIBUTE_INPUT_PREFIX.length)),
  };
}

/**
 * What a fragment stage reading the target inputs `targetReads` reads of the world-space surface
 * frame - the artifact's `surfaceReads`, from which the runtime builds exactly the builtins (and
 * the varyings carrying them) the stage needs.
 */
export function surfaceReadsOf(targetReads: readonly string[]): FXSurfaceReads {
  return {
    normal: targetReads.includes("geometryNormal"),
    tangent: targetReads.includes("geometryTangent"),
    position: targetReads.includes("worldPosition"),
  };
}

/**
 * The varyings the runtime declares for the particle properties a fragment stage reading the
 * target inputs `targetReads` reads (see {@link particleReadsOf}): the core position and lifecycle
 * as a `vec3` each, an attribute at its own width - as `packedVectors` counts them.
 */
export function fragmentPropertyVaryings(
  target: FXTarget,
  targetReads: readonly string[],
): { readonly components: number; readonly count: number }[] {
  const reads = particleReadsOf(targetReads);
  const vec3 = { components: 3, count: 1 };
  return [
    ...(reads.position ? [vec3] : []),
    ...(reads.lifecycle ? [vec3] : []),
    ...reads.attributes.map((name) => {
      const input = target.inputs.find(
        (candidate) => candidate.name === attributeVaryingName(name),
      );
      if (input === undefined) {
        throw new Error(
          `fragmentPropertyVaryings: target "${target.name}" has no attribute "${name}"`,
        );
      }
      return { components: input.type.components, count: 1 };
    }),
  ];
}

/**
 * Whether what a graph carries from its vertex to its fragment stage fits what `tier` leaves a
 * graph beside the heaviest particle material (`fxGraphVaryingAllowance`), counted by the
 * runtime's own packing rule: the `carried` values and the particle properties a fragment stage
 * reading `lateReads` needs as varyings (see {@link fragmentPropertyVaryings}). `fragmentReads` -
 * what the fragment stage reads of the target at all - fixes the surface frame the material
 * builds, which no move between the stages changes (it is per fragment); `lightingIntrinsics`
 * (empty: unlit) the lighting the graph's nodes call.
 */
export function crossingBudget(
  target: FXTarget,
  tier: FXGLSLRenderTier,
  fragmentReads: readonly string[],
  lightingIntrinsics: readonly string[],
): (carried: readonly FXValueType[], lateReads: readonly string[]) => boolean {
  const allowance = fxGraphVaryingAllowance(
    tier,
    surfaceReadsOf(fragmentReads),
    lightingIntrinsics,
  );
  return (carried, lateReads) =>
    packedVectors([
      ...carried.map((type) => fxPackedShape(type.glslTypeName)),
      ...fragmentPropertyVaryings(target, lateReads),
    ]) <= allowance;
}

/**
 * Whether a graph's draw uniforms fit beside its own: the `graphUniforms` it declares (numeric
 * types; samplers take no vector) and the external slots `externalSlots` - against what `tier`
 * leaves a graph's uniforms beside the heaviest material its code fixes
 * (`fxGraphUniformAllowance`), counted by the runtime's own packing rule. `fragmentReads` and
 * `lightingIntrinsics` fix that material, as for {@link crossingBudget}.
 */
export function drawUniformBudget(
  tier: FXGLSLRenderTier,
  fragmentReads: readonly string[],
  lightingIntrinsics: readonly string[],
  graphUniforms: readonly FXValueType[],
  externalSlots: readonly string[],
): (drawUniforms: readonly FXValueType[]) => boolean {
  const allowance = fxGraphUniformAllowance(
    tier,
    surfaceReadsOf(fragmentReads),
    lightingIntrinsics,
    externalSlots,
  );
  return (drawUniforms) =>
    packedVectors(
      [...graphUniforms, ...drawUniforms].map((type) => fxPackedShape(type.glslTypeName)),
    ) <= allowance;
}

/** Per-attribute render inputs: each requested attribute is readable in both stages through its
 *  `p_fx_<name>` varying, which the runtime's material fills from whichever packed attribute
 *  holds the field (or a constant zero when nothing writes it). */
function attributeRenderInputs(
  attributes: readonly FXAttributeRequest[],
  rate: FXInputRate,
): readonly FXTargetInput[] {
  return attributes.map((attribute) => ({
    name: attributeVaryingName(attribute.name),
    type: attribute.type,
    stages: BOTH_STAGES,
    rate,
    mediumPrecision: true,
  }));
}

/**
 * Optional per-vertex transform outputs, both `mat4`, defaulting to identity when unwired:
 *   worldPos = particleCenter + (particleTransform * (vertexTransform * meshVertex)).xyz
 * `vertexTransform` deforms the mesh in its own local space; `particleTransform` places/orients
 * the whole particle (a billboard is this slot fed a camera-facing rotation). Particle-only: a
 * VFX mesh is posed by its own scene transform, so the mesh target omits `particleTransform`.
 */
const VERTEX_TRANSFORM_OUTPUT: FXTargetOutput = {
  slot: "vertexTransform",
  type: MAT4,
  stage: FXShaderStage.VERTEX,
  required: false,
};
const PARTICLE_TRANSFORM_OUTPUT: FXTargetOutput = {
  slot: "particleTransform",
  type: MAT4,
  stage: FXShaderStage.VERTEX,
  required: false,
};

/**
 * The index of the mesh a particle draws of a variants geometry. Serialization feeds it from a
 * `variant-pick`, which rounds and clamps what the sink's slot is wired with, or picks by the
 * variants' weights when it is unwired. Particle-only, read per vertex from values of the
 * particle alone.
 */
export const FX_VARIANT_SLOT = "variant";

const VARIANT_OUTPUT: FXTargetOutput = {
  slot: FX_VARIANT_SLOT,
  type: FLOAT,
  stage: FXShaderStage.VERTEX,
  required: false,
};

// `additivity` 0 = "over", 1 = additive (blending only). `intensity` scales color, not alpha (all
// modes). `alphaThreshold` is the discard cutoff (all modes but opaque).
const COMPOSITING_OUTPUTS: readonly FXTargetOutput[] = [
  {
    slot: "additivity",
    type: FLOAT,
    stage: FXShaderStage.FRAGMENT,
    required: false,
    mediumPrecision: true,
  },
  {
    slot: "intensity",
    type: FLOAT,
    stage: FXShaderStage.FRAGMENT,
    required: false,
    mediumPrecision: true,
  },
  {
    slot: "alphaThreshold",
    type: FLOAT,
    stage: FXShaderStage.FRAGMENT,
    required: false,
    mediumPrecision: true,
  },
];

// The shadow's own cutoff (see SHADOW_OUTPUTS): read by the shadow program alone, so it moves where
// the cast shadow ends without touching the visible material - in every mode, opaque included.
const SHADOW_THRESHOLD_OUTPUT: FXTargetOutput = {
  slot: "shadowThreshold",
  type: FLOAT,
  stage: FXShaderStage.FRAGMENT,
  required: false,
  shadowOnly: true,
  mediumPrecision: true,
};

const ALBEDO_OUTPUT: FXTargetOutput = {
  slot: "albedo",
  type: VEC4,
  stage: FXShaderStage.FRAGMENT,
  required: true,
  mediumPrecision: true,
};

/** The surface slots shared by both render hosts (particle + VFX mesh): `albedo` (required), the
 *  compositing slots, the shadow's cutoff and the local-space `vertexTransform`. Shading
 *  normal/emission are node inputs, not surface slots. */
const SHARED_SURFACE_OUTPUTS: readonly FXTargetOutput[] = [
  ALBEDO_OUTPUT,
  ...COMPOSITING_OUTPUTS,
  SHADOW_THRESHOLD_OUTPUT,
  VERTEX_TRANSFORM_OUTPUT,
];

/** What a VFX mesh's shadow program reads: the albedo's alpha, the cutoffs the runtime picks
 *  between by render mode, and the vertex transform. */
const SHARED_SHADOW_OUTPUTS: readonly FXShadowOutput[] = [
  { slot: "alpha", from: "albedo", channels: "w" },
  // The runtime cuts at the shadow's own threshold when there is one.
  { slot: "alphaThreshold", from: "alphaThreshold", unless: "shadowThreshold" },
  { slot: "shadowThreshold", from: "shadowThreshold" },
  { slot: "vertexTransform", from: "vertexTransform" },
];

/** What a particle's shadow program reads: the mesh's, plus where the particle stands and which
 *  variant it draws. */
const SHADOW_OUTPUTS: readonly FXShadowOutput[] = [
  ...SHARED_SHADOW_OUTPUTS,
  { slot: "particleTransform", from: "particleTransform" },
  { slot: FX_VARIANT_SLOT, from: FX_VARIANT_SLOT },
];

/** Three's model-view matrix: what an emitter-space target hands over as `viewMatrix`. */
const EMITTER_SPACE_INPUTS: readonly FXTargetInput[] = [
  { name: "modelViewMatrix", type: MAT4, stages: BOTH_STAGES, rate: "view" },
];

const IDENTITY = construct(
  MAT4,
  litVec(1, 0, 0, 0),
  litVec(0, 1, 0, 0),
  litVec(0, 0, 1, 0),
  litVec(0, 0, 0, 1),
);

/**
 * What an emitter-space target hands over in the emitter's frame for the inputs named for the
 * world: `modelMatrix` (the emitter's frame into the simulation space) as the identity, the camera
 * through the inverse of the simulation matrix (once per tick on the CPU), and `viewMatrix` as
 * three's model-view matrix.
 */
const EMITTER_SPACE_ALIASES: NonNullable<FXTarget["aliases"]> = {
  modelMatrix: () => IDENTITY,
  cameraPosition: ({ fn, local }) =>
    swizzle(
      mul(
        local(
          "sp_inverse",
          fn.call("inverse", ref("targetInput", FX_SIMULATION_MATRIX_INPUT, MAT4)),
        ),
        construct(VEC4, ref("targetInput", "cameraPosition", VEC3), lit(1)),
      ),
      "xyz",
    ),
  viewMatrix: () => ref("targetInput", "modelViewMatrix", MAT4),
};

/** `target`, a world-space target, in the space of an emitter simulating as `simulation`. */
function inSimulationSpace(
  target: FXTarget,
  { simulationSpace = "world" }: FXEmitterSimulation,
): FXTarget {
  if (simulationSpace === "world") {
    return target;
  }
  return {
    ...target,
    name: `${target.name}-${simulationSpace}`,
    inputs: [...target.inputs, ...EMITTER_SPACE_INPUTS],
    simulationSpace,
    aliases: { ...target.aliases, ...EMITTER_SPACE_ALIASES },
  };
}

/** The seed of an emitter that stores it, behind the name every random seeds from. */
const STORED_SEED_ALIASES: NonNullable<FXTarget["aliases"]> = {
  [FX_RANDOM_SEED_INPUT]: () =>
    ref("targetInput", attributeVaryingName(FX_STORED_SEED.name), FX_STORED_SEED.type),
};

/** The per-particle part of a target named `kind` for an emitter simulating as `simulation`:
 *  `builtins` and what a particle carries beside them, `attributes` among it, read at `rate`. The
 *  attribute set is folded into the name. */
function particleInputs(
  kind: string,
  builtins: readonly FXTargetInput[],
  attributes: readonly FXAttributeRequest[],
  rate: FXInputRate,
  simulation: FXEmitterSimulation,
): Pick<FXTarget, "name" | "inputs" | "aliases"> {
  const carried = carriedAttributes(attributes, simulation);
  return {
    name: `${kind}${canonicalAttributeSuffix(carried)}`,
    inputs: [...builtins, ...attributeRenderInputs(carried, rate)],
    ...(storesSeed(simulation) ? { aliases: STORED_SEED_ALIASES } : {}),
  };
}

const SURFACE_OUTPUTS: readonly FXTargetOutput[] = [
  ...SHARED_SURFACE_OUTPUTS,
  PARTICLE_TRANSFORM_OUTPUT,
  VARIANT_OUTPUT,
];

/** The particle render target, extended with a `p_fx_<name>` input per requested attribute, with
 *  a shadow program only for an emitter that casts a shadow. The attribute set is folded into the
 *  target name, salting the structural hash; the shadow program is in its signature. */
export function buildParticleTarget(
  attributes: readonly FXAttributeRequest[] = [],
  castShadow = false,
  simulation: FXEmitterSimulation = {},
): FXTarget {
  return inSimulationSpace(
    {
      ...particleInputs("particle", PARTICLE_BUILTINS, attributes, "primitive", simulation),
      simulationSpace: "world",
      outputs: SURFACE_OUTPUTS,
      ...(castShadow ? { shadow: SHADOW_OUTPUTS } : {}),
    },
    simulation,
  );
}

export const FX_PARTICLE_TARGET: FXTarget = buildParticleTarget();

/** Per-particle builtins a VFX mesh has no runtime for - excluded from {@link MESH_BUILTINS},
 *  derived (not hand-copied) so a future {@link PARTICLE_BUILTINS} addition reaches it automatically. */
const PARTICLE_ONLY_BUILTIN_NAMES: ReadonlySet<string> = new Set([
  "PARTICLE_POSITION_X",
  "PARTICLE_POSITION_Y",
  "PARTICLE_POSITION_Z",
  "PARTICLE_POSITION",
  "PARTICLE_AGE",
  "PARTICLE_LIFETIME",
  "PARTICLE_ID",
  FX_RANDOM_SEED_INPUT,
  "p_cameraDistance",
]);

/** The VFX-mesh render builtins: the particle builtins minus everything per-particle. A VFX mesh
 *  is a single, non-instanced mesh with no particle state and no user attributes; it seeds its
 *  randoms by a seed of its own, one for the whole mesh (`FXDrawInputs.seed`). */
const MESH_BUILTINS: readonly FXTargetInput[] = [
  ...PARTICLE_BUILTINS.filter((input) => !PARTICLE_ONLY_BUILTIN_NAMES.has(input.name)),
  { name: FX_RANDOM_SEED_INPUT, type: FLOAT, stages: BOTH_STAGES, rate: "frame" },
];

/**
 * The VFX-mesh target. It has no particle builtins, so a node reading one (`custom-attribute`,
 * `life-ratio`, `dissolve`) fails validation, which restricts the palette.
 */
export function buildMeshTarget(castShadow = false): FXTarget {
  return {
    name: "mesh",
    simulationSpace: "world",
    inputs: MESH_BUILTINS,
    outputs: SHARED_SURFACE_OUTPUTS,
    ...(castShadow ? { shadow: SHARED_SHADOW_OUTPUTS } : {}),
  };
}

export const FX_MESH_TARGET: FXTarget = buildMeshTarget();

/** Particle builtins a trail does not expose: a ribbon segment has no authored surface frame, so
 *  every node reading `geometryNormal` or `geometryTangent` is kept out of a trail graph - the
 *  lighting nodes (ambient/lambert shading), normal-map, spherical-normal and surface-normal.
 *  A node that reads only the view (fresnel) stays. */
const TRAIL_EXCLUDED_BUILTIN_NAMES: ReadonlySet<string> = new Set([
  "geometryNormal",
  "geometryTangent",
]);

/**
 * The trail render builtins: every particle builtin - each one interpolated along the ribbon
 * between two recorded points of the particle's path, so per vertex, not per primitive - minus the
 * surface frame. `p_uv` means something else here: x runs along the trail (0 at the particle, 1 at
 * the tail) and y across it (0 -> 1), and it is readable in the vertex stage too, for a `width`
 * that tapers along the trail.
 */
const TRAIL_BUILTINS: readonly FXTargetInput[] = PARTICLE_BUILTINS.filter(
  (input) => !TRAIL_EXCLUDED_BUILTIN_NAMES.has(input.name),
).map((input) => ({
  ...input,
  stages: input.name === "p_uv" ? BOTH_STAGES : input.stages,
  rate: input.rate === "primitive" ? "vertex" : input.rate,
}));

/** The ribbon's width in world units at a vertex; `0.1` when unwired. */
const TRAIL_WIDTH_OUTPUT: FXTargetOutput = {
  slot: "width",
  type: FLOAT,
  stage: FXShaderStage.VERTEX,
  required: false,
};

/** The trail surface interface: `albedo`, the compositing slots, and the ribbon `width`. */
const TRAIL_OUTPUTS: readonly FXTargetOutput[] = [
  ALBEDO_OUTPUT,
  ...COMPOSITING_OUTPUTS,
  TRAIL_WIDTH_OUTPUT,
];

/** The trail render target (an emitter's trail graph), with a `p_fx_<name>` input per requested
 *  attribute - read off the particle's recorded path like every other builtin. */
export function buildTrailTarget(
  attributes: readonly FXAttributeRequest[] = [],
  simulation: FXEmitterSimulation = {},
): FXTarget {
  return inSimulationSpace(
    {
      ...particleInputs("trail", TRAIL_BUILTINS, attributes, "vertex", simulation),
      simulationSpace: "world",
      outputs: TRAIL_OUTPUTS,
    },
    simulation,
  );
}

export const FX_TRAIL_TARGET: FXTarget = buildTrailTarget();

/**
 * The ribbon render target (an emitter's ribbon graph): the trail's builtins and surface, each
 * builtin interpolated between two particles born one after the other instead of two points of one
 * particle's path. `p_uv.x` runs along the ribbon from its newest particle (0): each point's age
 * over its lifetime, or a repeat every few particles (the ribbon sink's UV).
 */
export function buildRibbonTarget(
  attributes: readonly FXAttributeRequest[] = [],
  simulation: FXEmitterSimulation = {},
): FXTarget {
  return inSimulationSpace(
    {
      ...particleInputs("ribbon", TRAIL_BUILTINS, attributes, "vertex", simulation),
      simulationSpace: "world",
      outputs: TRAIL_OUTPUTS,
    },
    simulation,
  );
}

export const FX_RIBBON_TARGET: FXTarget = buildRibbonTarget();

/** The target strip `strip`'s graph compiles against, with a `p_fx_<name>` input per requested
 *  attribute. */
export function buildStripTarget(
  strip: "trail" | "ribbon",
  attributes: readonly FXAttributeRequest[],
  simulation: FXEmitterSimulation,
): FXTarget {
  return strip === "trail"
    ? buildTrailTarget(attributes, simulation)
    : buildRibbonTarget(attributes, simulation);
}
