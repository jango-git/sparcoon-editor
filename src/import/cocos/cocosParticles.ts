/**
 * Reads the particle systems of a Cocos Creator prefab into the import's model: the modules of
 * each system, its renderer, and where it sits under the other systems. Cocos Creator's space is
 * right-handed with Y up, as the editor's is, so positions and rotations carry over as they are.
 * Angles are radians in the file already.
 *
 * On the CPU, velocity and force modules play in the system's simulation space whatever space
 * they name. On the GPU they play in the space they name, and limits, noise, trails and gravity
 * are left out.
 */

import type { Matrix4 } from "three";

import type {
  Burst,
  EmissionModule,
  ImportedEffect,
  LimitVelocityModule,
  MainModule,
  NoiseModule,
  ParticleMaterial,
  ParticleSystem,
  RendererModule,
  RenderMode,
  Scalar,
  ShapeKind,
  ShapeModule,
  SimulationSpace,
  SizeValue,
  TextureSheetModule,
  TrailModule,
  Transform,
  Vector3,
  Vector3Module,
} from "../particleModel";
import { nestedPrefabNotes } from "../projectImport";
import { matrixUnder, transformOfMatrix } from "../transforms";
import { curveValueAt, isZeroScalar, scalarMean, scaledScalar } from "../values";
import {
  booleanOf,
  type CocosObjects,
  type JsonObject,
  numberOf,
  textOf,
  uuidOf,
} from "./cocosJson";
import { defaultMaterial, defaultTrailMaterial } from "./cocosMaterials";
import {
  colorValueOf,
  quaternionOf,
  rotationOfEuler,
  scalarOf,
  upperColorOf,
  upperOf,
  vectorOf,
} from "./cocosValues";

/** The materials and textures of the project a prefab is read from. */
export interface CocosAssets {
  /** The material with UUID `uuid`, `undefined` for one the import cannot read. */
  material(uuid: string): ParticleMaterial | undefined;
  /** The project path of the texture with UUID `uuid`. */
  texturePath(uuid: string): string | undefined;
}

/** Cocos Creator's gravity as a share of the model's, 9.81 down. */
const GRAVITY_SHARE = 9.8 / 9.81;

/** `_simulationSpace`, `space` and `scaleSpace` as Cocos numbers them: World, then Local. */
const SPACE_WORLD = 0;

/** Shape types, as `_shapeType` numbers them. */
const SHAPE_BOX = 0;
const SHAPE_CIRCLE = 1;
const SHAPE_CONE = 2;
const SHAPE_HEMISPHERE = 4;

/** Where a shape emits from, as `emitFrom` numbers it. */
const EMIT_BASE = 0;
const EMIT_EDGE = 1;
const EMIT_SHELL = 2;
const EMIT_VOLUME = 3;

/** A cone's angle where the file has none, 25 degrees. */
const DEFAULT_CONE_ANGLE = (25 * Math.PI) / 180;

const RENDER_MODES: readonly RenderMode[] = [
  "billboard",
  "stretched",
  "horizontal",
  "vertical",
  "mesh",
];

/** The texture animation's `animation` that plays one row of the sheet. */
const SINGLE_ROW = 1;

/** The particle systems of the prefab holding `objects`, named `name`. */
export function readCocosEffect(
  objects: CocosObjects,
  name: string,
  assets: CocosAssets,
): ImportedEffect {
  const systems: ParticleSystem[] = [];
  let nestedPrefabs = 0;
  const visit = (node: JsonObject, parent: Matrix4 | undefined): void => {
    const prefabInfo = objects.object(node["_prefab"]);
    if (parent !== undefined && objects.object(prefabInfo?.["instance"]) !== undefined) {
      nestedPrefabs += 1;
      return;
    }
    const local = {
      position: vectorOf(node["_lpos"], [0, 0, 0]),
      rotation: quaternionOf(node["_lrot"]),
      scale: vectorOf(node["_lscale"], [1, 1, 1]),
    };
    const world = matrixUnder(parent, local);
    for (const component of objects.objectList(node["_components"])) {
      if (component["__type__"] === "cc.ParticleSystem") {
        systems.push(
          readSystem(component, objects, assets, {
            id: String(systems.length),
            name: textOf(node["_name"]) ?? "Particle System",
            transform: transformOfMatrix(world),
            ownScale: local.scale,
          }),
        );
      }
    }
    for (const child of objects.objectList(node["_children"])) {
      visit(child, world);
    }
  };
  const root = objects.object(objects.at(0)?.["data"]);
  if (root !== undefined) {
    visit(root, undefined);
  }
  return { name, systems, notes: nestedPrefabNotes(nestedPrefabs) };
}

interface SystemContext {
  readonly id: string;
  readonly name: string;
  /** Relative to the effect's root, its scale the whole hierarchy's. */
  readonly transform: Transform;
  /** The scale of the system's own node. */
  readonly ownScale: Vector3;
}

function readSystem(
  system: JsonObject,
  objects: CocosObjects,
  assets: CocosAssets,
  context: SystemContext,
): ParticleSystem {
  const notes: string[] = [];
  const scaleSpace = numberOf(system["scaleSpace"]) ?? 1;
  if (
    scaleSpace !== SPACE_WORLD &&
    context.transform.scale.some(
      (axis, index) => Math.abs(axis - (context.ownScale[index] ?? 1)) > 1e-6,
    )
  ) {
    notes.push("Scale Space: the particles' size scaled by the parents' scale too");
  }
  const module = (key: string): JsonObject | undefined => {
    const value = objects.object(system[key]);
    const enabled = booleanOf(value?.["_enable"]) ?? booleanOf(value?.["enable"]);
    return enabled === true ? value : undefined;
  };
  const renderer = objects.object(system["renderer"]) ?? {};
  const gpu = booleanOf(renderer["_useGPU"]) === true;
  const simulationSpace = spaceOf(system["_simulationSpace"]);
  const onCpu = (value: JsonObject | undefined, label: string): JsonObject | undefined => {
    if (value !== undefined && gpu) {
      notes.push(`${label}: left out, since Use GPU does not play it`);
      return undefined;
    }
    return value;
  };
  const vectorModule = (value: JsonObject): Vector3Module => ({
    x: scalarOf(objects, value["x"]),
    y: scalarOf(objects, value["y"]),
    z: scalarOf(objects, value["z"]),
    space: gpu ? spaceOf(value["space"]) : simulationSpace,
  });

  const main = readMain(system, objects, simulationSpace, gpu, notes);
  const velocity = module("_velocityOvertimeModule");
  const force = module("_forceOvertimeModule");
  const limit = onCpu(module("_limitVelocityOvertimeModule"), "Limit Velocity");
  const color = module("_colorOverLifetimeModule");
  const size = module("_sizeOvertimeModule");
  const rotation = module("_rotationOvertimeModule");
  const noise = onCpu(module("_noiseModule"), "Noise");
  const sheet = module("_textureAnimationModule");
  const shape = module("_shapeModule");
  const trail = onCpu(module("_trailModule"), "Trails");
  if (rotation !== undefined && booleanOf(rotation["_separateAxes"]) === true) {
    notes.push("Rotation over Lifetime: per-axis rotation read as the Z rotation");
  }
  return {
    id: context.id,
    name: context.name,
    transform: context.transform,
    main,
    emission: readEmission(system, objects),
    shape: shape === undefined ? undefined : readShape(shape, notes),
    velocityOverLifetime:
      velocity === undefined
        ? undefined
        : {
            ...vectorModule(velocity),
            speedModifier: scalarOf(objects, velocity["speedModifier"], 1),
          },
    limitVelocity: limit === undefined ? undefined : readLimit(limit, objects, notes),
    inheritVelocity: undefined,
    forceOverLifetime: force === undefined ? undefined : vectorModule(force),
    colorOverLifetime: color === undefined ? undefined : colorValueOf(objects, color["color"]),
    colorBySpeed: undefined,
    sizeOverLifetime:
      size === undefined
        ? undefined
        : sizeValueOf(objects, size, booleanOf(size["separateAxes"]) === true, size["size"], [
            "x",
            "y",
            "z",
          ]),
    sizeBySpeed: undefined,
    rotationOverLifetime: rotation === undefined ? undefined : scalarOf(objects, rotation["z"]),
    rotationBySpeed: undefined,
    noise: noise === undefined ? undefined : readNoise(noise, notes),
    collision: undefined,
    textureSheet: sheet === undefined ? undefined : readTextureSheet(sheet, objects),
    trail:
      trail === undefined ? undefined : readTrail(trail, objects, scalarMean(main.startLifetime)),
    subEmitters: [],
    renderer: readRenderer(system, renderer, trail !== undefined, assets, notes),
    notes,
  };
}

function readMain(
  system: JsonObject,
  objects: CocosObjects,
  simulationSpace: SimulationSpace,
  gpu: boolean,
  notes: string[],
): MainModule {
  if (booleanOf(system["startRotation3D"]) === true) {
    notes.push("Start Rotation: 3D rotation read as the Z rotation");
  }
  let gravity = scaledScalar(scalarOf(objects, system["gravityModifier"]), GRAVITY_SHARE);
  if (gpu && !isZeroScalar(gravity)) {
    notes.push("Gravity Modifier: left out, since Use GPU does not play it");
    gravity = { kind: "constant", value: 0 };
  } else if (gravity.kind === "curve" || gravity.kind === "curveRange") {
    notes.push(
      "Gravity Modifier: a curve over the particle's life read over the system's duration",
    );
  }
  return {
    duration: numberOf(system["duration"]) ?? 5,
    looping: booleanOf(system["loop"]) ?? true,
    prewarm: booleanOf(system["_prewarm"]) ?? false,
    startDelay: atStart(upperOf(scalarOf(objects, system["startDelay"]))),
    startLifetime: scalarOf(objects, system["startLifetime"], 5),
    startSpeed: scalarOf(objects, system["startSpeed"], 5),
    startSize: sizeValueOf(
      objects,
      system,
      booleanOf(system["startSize3D"]) === true,
      system["startSizeX"] ?? system["startSize"],
      ["startSizeX", "startSizeY", "startSizeZ"],
    ),
    startRotation: scalarOf(objects, system["startRotationZ"] ?? system["startRotation"]),
    startColor: colorValueOf(objects, system["startColor"]),
    gravityModifier: gravity,
    simulationSpace,
    simulationSpeed: numberOf(system["simulationSpeed"]) ?? 1,
    maxParticles: numberOf(system["_capacity"] ?? system["capacity"]) ?? 100,
  };
}

/**
 * The emission: a rate over time and over distance, and bursts. A burst repeated 0 times never
 * fires, so it is left out.
 */
function readEmission(system: JsonObject, objects: CocosObjects): EmissionModule {
  const bursts: Burst[] = objects.objectList(system["bursts"]).map((burst) => ({
    time: numberOf(burst["_time"] ?? burst["time"]) ?? 0,
    count: upperOf(scalarOf(objects, burst["count"])),
    cycles: numberOf(burst["_repeatCount"] ?? burst["repeatCount"]) ?? 1,
    interval: numberOf(burst["repeatInterval"]) ?? 1,
    probability: 1,
  }));
  return {
    rateOverTime: upperOf(scalarOf(objects, system["rateOverTime"], 10)),
    rateOverDistance: upperOf(scalarOf(objects, system["rateOverDistance"])),
    bursts: bursts.filter((burst) => burst.cycles > 0),
  };
}

function readShape(shape: JsonObject, notes: string[]): ShapeModule {
  const type = numberOf(shape["_shapeType"] ?? shape["shapeType"]) ?? SHAPE_CONE;
  const emitFrom = numberOf(shape["emitFrom"]) ?? EMIT_VOLUME;
  let kind: ShapeKind;
  let shell = emitFrom === EMIT_SHELL;
  switch (type) {
    case SHAPE_BOX:
      kind = emitFrom === EMIT_SHELL ? "boxShell" : emitFrom === EMIT_EDGE ? "boxEdge" : "box";
      shell = false;
      if (emitFrom === EMIT_BASE) {
        notes.push("Shape: a box emitting from its base read as from its volume");
      }
      if (
        (emitFrom === EMIT_SHELL || emitFrom === EMIT_EDGE) &&
        vectorOf(shape["boxThickness"], [0, 0, 0]).some((axis) => axis !== 0)
      ) {
        notes.push("Shape: Box Thickness left out");
      }
      break;
    case SHAPE_CIRCLE:
      kind = "circle";
      shell = false;
      break;
    case SHAPE_CONE:
      kind = emitFrom === EMIT_VOLUME ? "coneVolume" : "cone";
      if (emitFrom === EMIT_EDGE) {
        notes.push("Shape: a cone emitting from its edge read as from its base");
      }
      break;
    case SHAPE_HEMISPHERE:
      kind = "hemisphere";
      break;
    default:
      kind = "sphere";
  }
  if ((numberOf(shape["arcMode"]) ?? 0) !== 0) {
    notes.push("Shape: the Loop and Ping-Pong arc modes read as random");
  }
  if ((numberOf(shape["randomPositionAmount"]) ?? 0) !== 0) {
    notes.push("Shape: Random Position Amount left out");
  }
  const sphericalDirection = numberOf(shape["sphericalDirectionAmount"]) ?? 0;
  if (sphericalDirection > 0) {
    notes.push("Shape: Spherical Direction Amount keeps the start speed");
  }
  return {
    kind,
    radius: numberOf(shape["radius"]) ?? 1,
    radiusThickness: shell ? 0 : (numberOf(shape["radiusThickness"]) ?? 1),
    angle: numberOf(shape["_angle"] ?? shape["angle"]) ?? DEFAULT_CONE_ANGLE,
    arc: numberOf(shape["_arc"] ?? shape["arc"]) ?? Math.PI * 2,
    length: numberOf(shape["length"]) ?? 5,
    donutRadius: 0,
    transform: {
      position: vectorOf(shape["_position"] ?? shape["position"], [0, 0, 0]),
      rotation: rotationOfEuler(vectorOf(shape["_rotation"] ?? shape["rotation"], [0, 0, 0])),
      scale: vectorOf(shape["_scale"] ?? shape["scale"], [1, 1, 1]),
    },
    randomDirection: 0,
    sphericalDirection,
  };
}

/**
 * The speed limit. Cocos takes `dampen` of the whole speed off each frame, down to the limit, so
 * a dampen of 1 or more holds the speed at the limit at once.
 */
function readLimit(limit: JsonObject, objects: CocosObjects, notes: string[]): LimitVelocityModule {
  const separate = booleanOf(limit["separateAxes"]) === true;
  if (separate) {
    notes.push("Limit Velocity: per-axis limits read as the X limit on the speed");
  }
  const dampen = numberOf(limit["dampen"]) ?? 3;
  if (dampen < 1) {
    notes.push("Limit Velocity: a dampen below 1 read as a share of the speed over the limit");
  }
  return {
    speed: scalarOf(objects, limit[separate ? "limitX" : "limit"]),
    dampen: Math.min(1, dampen),
    drag: { kind: "constant", value: 0 },
  };
}

function readNoise(noise: JsonObject, notes: string[]): NoiseModule {
  const axes = (name: string, missing: number): number[] =>
    ["X", "Y", "Z"].map(
      (axis) => numberOf(noise[`_${name}${axis}`] ?? noise[`${name}${axis}`]) ?? missing,
    );
  const strengths = axes("strength", 10);
  const speeds = axes("noiseSpeed", 0);
  if (new Set(strengths).size > 1 || new Set(speeds).size > 1) {
    notes.push("Noise: per-axis strength and speed read as the largest axis");
  }
  notes.push("Noise: a random jitter each frame read as smooth noise");
  const largest = (values: readonly number[]): Scalar => ({
    kind: "constant",
    value: Math.max(...values.map(Math.abs)),
  });
  return {
    strength: largest(strengths),
    frequency: numberOf(noise["_noiseFrequency"] ?? noise["noiseFrequency"]) ?? 1,
    scrollSpeed: largest(speeds),
    octaves: numberOf(noise["_octaves"] ?? noise["octaves"]) ?? 1,
  };
}

/**
 * The texture animation. Cocos counts the start frame in frames and cycles it with the rest, so
 * it becomes a share of the sheet times the cycles.
 */
function readTextureSheet(sheet: JsonObject, objects: CocosObjects): TextureSheetModule {
  const tilesX = Math.max(1, numberOf(sheet["_numTilesX"] ?? sheet["numTilesX"]) ?? 1);
  const tilesY = Math.max(1, numberOf(sheet["_numTilesY"] ?? sheet["numTilesY"]) ?? 1);
  const cycles = numberOf(sheet["cycleCount"]) ?? 0;
  return {
    tilesX,
    tilesY,
    singleRow: numberOf(sheet["animation"]) === SINGLE_ROW,
    frameOverTime: scalarOf(objects, sheet["frameOverTime"]),
    startFrame: scaledScalar(scalarOf(objects, sheet["startFrame"]), cycles / (tilesX * tilesY)),
    cycles,
  };
}

/**
 * The trails. Cocos gives a trail's lifetime in seconds, which becomes a share of the particle's
 * mean lifetime, `startLifetime`.
 */
function readTrail(trail: JsonObject, objects: CocosObjects, startLifetime: number): TrailModule {
  const seconds = upperOf(scalarOf(objects, trail["lifeTime"]));
  return {
    mode: "particles",
    ratio: 1,
    lifetime: startLifetime > 0 ? scaledScalar(seconds, 1 / startLifetime) : seconds,
    minVertexDistance:
      numberOf(trail["_minParticleDistance"] ?? trail["minParticleDistance"]) ?? 0.1,
    dieWithParticles: true,
    sizeAffectsWidth: booleanOf(trail["widthFromParticle"]) ?? true,
    inheritParticleColor: booleanOf(trail["colorFromParticle"]) ?? false,
    colorOverLifetime: upperColorOf(colorValueOf(objects, trail["colorOvertime"])),
    widthOverTrail: upperOf(scalarOf(objects, trail["widthRatio"], 1)),
    colorOverTrail: upperColorOf(colorValueOf(objects, trail["colorOverTrail"])),
  };
}

/**
 * The renderer. A system draws with Cocos Creator's default material where it names none, with
 * the texture its renderer names, and its trails with the default trail material.
 */
function readRenderer(
  system: JsonObject,
  renderer: JsonObject,
  hasTrail: boolean,
  assets: CocosAssets,
  notes: string[],
): RendererModule {
  const mode = RENDER_MODES[numberOf(renderer["_renderMode"]) ?? 0] ?? "billboard";
  if (mode === "stretched") {
    notes.push("Renderer: a stretched particle drawn centered on it, not trailing back from it");
  }
  const materials = system["_materials"];
  const [particleMaterial, trailMaterial] = Array.isArray(materials)
    ? (materials as readonly unknown[])
    : [];
  const resolve = (
    value: unknown,
    fallback: () => ParticleMaterial,
    label: string,
  ): ParticleMaterial | undefined => {
    const uuid = uuidOf(value);
    if (uuid === undefined) {
      return fallback();
    }
    const material = assets.material(uuid);
    if (material === undefined) {
      notes.push(`Renderer: ${label} not found, drawn untextured`);
    }
    return material;
  };
  const textureUuid = uuidOf(renderer["_mainTexture"]);
  return {
    mode,
    drawsParticles: true,
    material: resolve(
      particleMaterial,
      () =>
        defaultMaterial(textureUuid === undefined ? undefined : assets.texturePath(textureUuid)),
      "material",
    ),
    trailMaterial: hasTrail
      ? resolve(trailMaterial, defaultTrailMaterial, "trail material")
      : undefined,
    velocityScale: numberOf(renderer["_velocityScale"]) ?? 1,
    lengthScale: numberOf(renderer["_lengthScale"]) ?? 1,
  };
}

/** A size: `uniform` for every axis, or the fields named in `axes` when `separate`. */
function sizeValueOf(
  objects: CocosObjects,
  module: JsonObject,
  separate: boolean,
  uniform: unknown,
  [x, y, z]: readonly [string, string, string],
): SizeValue {
  const axis = (value: unknown): Scalar => scalarOf(objects, value, 1);
  return separate
    ? { kind: "axes", x: axis(module[x]), y: axis(module[y]), z: axis(module[z]) }
    : { kind: "uniform", size: axis(uniform) };
}

function spaceOf(value: unknown): SimulationSpace {
  return numberOf(value) === SPACE_WORLD ? "world" : "local";
}

/** `scalar` as it is when the system starts: a curve's value at its start. */
function atStart(scalar: Scalar): Scalar {
  return scalar.kind === "curve"
    ? { kind: "constant", value: curveValueAt(scalar.curve, 0) * scalar.scale }
    : scalar;
}
