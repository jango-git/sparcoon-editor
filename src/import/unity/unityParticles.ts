/**
 * Reads the particle systems of a Unity prefab or scene into the import's model: the Shuriken
 * modules of each system, its renderer, and where it sits under the other systems. Positions and
 * rotations move from Unity's left-handed space to the editor's right-handed one by negating Z.
 */

import { Euler, Matrix4, Quaternion as ThreeQuaternion, Vector3 as ThreeVector3 } from "three";

import type {
  Burst,
  BySpeed,
  CollisionModule,
  CollisionPlane,
  ColorValue,
  Curve,
  EmissionModule,
  Gradient,
  ImportedEffect,
  InheritVelocityModule,
  MainModule,
  NoiseModule,
  ParticleMaterial,
  ParticleSystem,
  Quaternion,
  RendererModule,
  RenderMode,
  Scalar,
  ShapeKind,
  ShapeModule,
  SizeValue,
  SubEmitter,
  SubEmitterTrigger,
  TextureSheetModule,
  TrailModule,
  Transform,
  Vector3,
  Vector3Module,
} from "../particleModel";
import { isZeroScalar, scaledScalar } from "../values";
import {
  colorOf,
  fileIdOf,
  listOf,
  mapOf,
  numberOf,
  referenceOf,
  textOf,
  type UnityReference,
  vectorOf,
} from "./unityValues";
import { isYamlMap, type UnityObject, type YamlMap, type YamlValue } from "./unityYaml";

/** Finds the material a renderer references, or `undefined` for one the import cannot read. */
export type MaterialResolver = (reference: UnityReference) => ParticleMaterial | undefined;

/**
 * What a system's transform scale applies to, as `scalingMode` numbers it: the whole hierarchy's
 * scale, only the system's own, or only its shape.
 */
const SCALING_HIERARCHY = 0;
const SCALING_LOCAL = 1;
const SCALING_SHAPE = 2;

const CLASS_TRANSFORM = 4;
const CLASS_PARTICLE_SYSTEM = 198;
const CLASS_PARTICLE_SYSTEM_RENDERER = 199;
const CLASS_PREFAB = 1001;

/** Modules read only as a note, which the import leaves out. */
const LEFT_OUT_MODULES: readonly (readonly [string, string])[] = [
  ["ExternalForcesModule", "External Forces"],
  ["TriggerModule", "Triggers"],
  ["LightsModule", "Lights"],
  ["CustomDataModule", "Custom Data"],
];

/** The collision module's `type` in its Planes mode, and the planes of versions before `m_Planes`. */
const COLLISION_PLANES = 0;
const LEGACY_PLANE_FIELDS = ["plane0", "plane1", "plane2", "plane3", "plane4", "plane5"];

const SHAPE_KINDS: Readonly<Record<number, ShapeKind>> = {
  0: "sphere",
  1: "sphere",
  2: "hemisphere",
  3: "hemisphere",
  4: "cone",
  5: "box",
  6: "mesh",
  7: "cone",
  8: "coneVolume",
  9: "coneVolume",
  10: "circle",
  11: "circle",
  12: "edge",
  13: "mesh",
  14: "mesh",
  15: "boxShell",
  16: "boxEdge",
  17: "donut",
  18: "rectangle",
};

/** The kill speed Unity writes for a particle no speed kills. */
const NEVER_KILL_SPEED = 1e4;

/** Shell shapes of old Unity versions: born on the surface only. */
const SHELL_SHAPES = new Set([1, 3, 7, 9, 11]);

const SUB_EMITTER_TRIGGERS: readonly SubEmitterTrigger[] = [
  "birth",
  "collision",
  "death",
  "trigger",
  "manual",
];

const RENDER_MODES: readonly RenderMode[] = [
  "billboard",
  "stretched",
  "horizontal",
  "vertical",
  "mesh",
];

/** The `m_RenderMode` of a renderer that draws only the trails of its particles. */
const RENDER_MODE_NONE = 5;

/** The particle systems of the Unity file holding `objects`, named `name`. */
export function readUnityEffect(
  objects: readonly UnityObject[],
  name: string,
  resolveMaterial: MaterialResolver,
): ImportedEffect {
  const byId = new Map(objects.map((object) => [object.fileId, object]));
  const componentsOf = new Map<string, UnityObject[]>();
  for (const object of objects) {
    const owner = fileIdOf(object.fields["m_GameObject"]);
    if (owner !== undefined) {
      componentsOf.set(owner, [...(componentsOf.get(owner) ?? []), object]);
    }
  }
  const transformOf = (gameObjectId: string): UnityObject | undefined =>
    componentsOf.get(gameObjectId)?.find((object) => object.classId === CLASS_TRANSFORM);
  const worldMatrices = new Map<string, Matrix4>();
  const worldMatrixOf = (transform: UnityObject): Matrix4 => {
    const known = worldMatrices.get(transform.fileId);
    if (known !== undefined) {
      return known;
    }
    const local = transformOfFields(transform.fields);
    const father = byId.get(fileIdOf(transform.fields["m_Father"]) ?? "");
    const world =
      father === undefined
        ? matrixOf({ ...local, position: [0, 0, 0] })
        : worldMatrixOf(father).clone().multiply(matrixOf(local));
    worldMatrices.set(transform.fileId, world);
    return world;
  };

  const systems: ParticleSystem[] = [];
  for (const object of objects) {
    if (object.classId !== CLASS_PARTICLE_SYSTEM || object.stripped) {
      continue;
    }
    const gameObjectId = fileIdOf(object.fields["m_GameObject"]) ?? "";
    const gameObject = byId.get(gameObjectId);
    const transform = transformOf(gameObjectId);
    const world = transformOfMatrix(
      transform === undefined ? new Matrix4() : worldMatrixOf(transform),
    );
    const ownScale =
      transform === undefined ? world.scale : transformOfFields(transform.fields).scale;
    const scalingMode = numberOf(object.fields["scalingMode"]) ?? SCALING_LOCAL;
    const renderer = componentsOf
      .get(gameObjectId)
      ?.find((component) => component.classId === CLASS_PARTICLE_SYSTEM_RENDERER);
    systems.push(
      readSystem(object.fields, {
        id: gameObjectId,
        name: textOf(gameObject?.fields["m_Name"]) ?? "Particle System",
        transform: {
          ...world,
          scale:
            scalingMode === SCALING_HIERARCHY
              ? world.scale
              : scalingMode === SCALING_LOCAL
                ? ownScale
                : [1, 1, 1],
        },
        shapeScale: scalingMode === SCALING_SHAPE ? world.scale : [1, 1, 1],
        renderer: renderer?.fields,
        resolveMaterial,
        planeMatrixOf: (transformId) => {
          const plane = byId.get(transformId);
          return plane?.classId === CLASS_TRANSFORM ? worldMatrixOf(plane) : undefined;
        },
        systemIdOf: (particleSystemId) => {
          const target = byId.get(particleSystemId);
          return target === undefined ? undefined : fileIdOf(target.fields["m_GameObject"]);
        },
      }),
    );
  }
  const nestedPrefabs = objects.filter(
    (object) => object.classId === CLASS_PREFAB && object.type === "PrefabInstance",
  );
  return {
    name,
    systems,
    notes:
      nestedPrefabs.length > 0
        ? [`${String(nestedPrefabs.length)} nested prefab(s) left out: import each on its own`]
        : [],
  };
}

interface SystemContext {
  readonly id: string;
  readonly name: string;
  readonly transform: Transform;
  /** What the shape is scaled by besides its own scale: the transform's, in the Shape mode. */
  readonly shapeScale: Vector3;
  readonly renderer: YamlMap | undefined;
  readonly resolveMaterial: MaterialResolver;
  /** The world matrix of the transform with file ID `transformId`, if it is in the file. */
  readonly planeMatrixOf: (transformId: string) => Matrix4 | undefined;
  /** The game object of the particle system with file ID `particleSystemId`. */
  readonly systemIdOf: (particleSystemId: string) => string | undefined;
}

function readSystem(fields: YamlMap, context: SystemContext): ParticleSystem {
  const notes: string[] = [];
  const module = (key: string): YamlMap | undefined => {
    const value = fields[key];
    return isYamlMap(value) && numberOf(value["enabled"]) === 1 ? value : undefined;
  };
  for (const [key, label] of LEFT_OUT_MODULES) {
    if (module(key) !== undefined) {
      notes.push(`${label} left out`);
    }
  }
  const initial = mapOf(fields["InitialModule"]);
  const velocity = module("VelocityModule");
  const clampVelocity = module("ClampVelocityModule");
  const force = module("ForceModule");
  const color = module("ColorModule");
  const size = module("SizeModule");
  const rotation = module("RotationModule");
  const noise = module("NoiseModule");
  const uv = module("UVModule");
  const sub = module("SubModule");
  const shape = module("ShapeModule");
  const emission = module("EmissionModule");
  const inheritVelocity = module("InheritVelocityModule");
  const sizeBySpeed = module("SizeBySpeedModule");
  const colorBySpeed = module("ColorBySpeedModule");
  const rotationBySpeed = module("RotationBySpeedModule");
  const collision = module("CollisionModule");
  const trail = module("TrailModule");
  if (velocity !== undefined && hasOrbitalOrRadial(velocity)) {
    notes.push("Velocity over Lifetime: orbital and radial velocity left out");
  }
  for (const [rotating, label] of [
    [rotation, "Rotation over Lifetime"],
    [rotationBySpeed, "Rotation by Speed"],
  ] as const) {
    if (rotating !== undefined && numberOf(rotating["separateAxes"]) === 1) {
      notes.push(`${label}: per-axis rotation read as the Z rotation`);
    }
  }
  if (clampVelocity !== undefined && numberOf(clampVelocity["separateAxis"]) === 1) {
    notes.push("Limit Velocity over Lifetime: per-axis limits read as the X limit on the speed");
  }
  return {
    id: context.id,
    name: context.name,
    transform: context.transform,
    main: readMain(fields, initial),
    emission: emission === undefined ? undefined : readEmission(emission),
    shape: shape === undefined ? undefined : readShape(shape, context.shapeScale, notes),
    velocityOverLifetime:
      velocity === undefined
        ? undefined
        : { ...readVector(velocity), speedModifier: scalarOf(velocity["speedModifier"], 1) },
    limitVelocity:
      clampVelocity === undefined
        ? undefined
        : {
            speed: scalarOf(
              clampVelocity[numberOf(clampVelocity["separateAxis"]) === 1 ? "x" : "magnitude"],
            ),
            dampen: numberOf(clampVelocity["dampen"]) ?? 0,
            drag: scalarOf(clampVelocity["drag"]),
          },
    inheritVelocity:
      inheritVelocity === undefined ? undefined : readInheritVelocity(inheritVelocity),
    forceOverLifetime: force === undefined ? undefined : readVector(force),
    colorOverLifetime: color === undefined ? undefined : colorValueOf(color["gradient"]),
    colorBySpeed:
      colorBySpeed === undefined
        ? undefined
        : bySpeedOf(colorBySpeed, colorValueOf(colorBySpeed["gradient"])),
    sizeOverLifetime: size === undefined ? undefined : sizeValueOf(size, "curve", "y", "z"),
    sizeBySpeed:
      sizeBySpeed === undefined
        ? undefined
        : bySpeedOf(sizeBySpeed, sizeValueOf(sizeBySpeed, "curve", "y", "z")),
    rotationOverLifetime: rotation === undefined ? undefined : negated(scalarOf(rotation["curve"])),
    rotationBySpeed:
      rotationBySpeed === undefined
        ? undefined
        : bySpeedOf(rotationBySpeed, negated(scalarOf(rotationBySpeed["curve"]))),
    noise: noise === undefined ? undefined : readNoise(noise),
    collision: collision === undefined ? undefined : readCollision(collision, context, notes),
    textureSheet: uv === undefined ? undefined : readTextureSheet(uv, notes),
    trail: trail === undefined ? undefined : readTrail(trail),
    subEmitters: sub === undefined ? [] : readSubEmitters(sub, context),
    renderer: readRenderer(context.renderer, context, notes),
    notes,
  };
}

function readMain(fields: YamlMap, initial: YamlMap): MainModule {
  return {
    duration: numberOf(fields["lengthInSec"]) ?? 5,
    looping: numberOf(fields["looping"]) === 1,
    prewarm: numberOf(fields["prewarm"]) === 1,
    startDelay: scalarOf(fields["startDelay"]),
    startLifetime: scalarOf(initial["startLifetime"]),
    startSpeed: scalarOf(initial["startSpeed"]),
    startSize: sizeValueOf(initial, "startSize", "startSizeY", "startSizeZ", "size3D"),
    startRotation: negated(scalarOf(initial["startRotation"])),
    startColor: colorValueOf(initial["startColor"]),
    gravityModifier: scalarOf(initial["gravityModifier"]),
    simulationSpace: numberOf(fields["moveWithTransform"]) === 1 ? "world" : "local",
    simulationSpeed: numberOf(fields["simulationSpeed"]) ?? 1,
    maxParticles: numberOf(initial["maxNumParticles"]) ?? 1000,
  };
}

/**
 * The emission module. Before Unity 5.5 it has one `rate`, per second or, with `m_Type` 1, per
 * unit travelled.
 */
function readEmission(emission: YamlMap): EmissionModule {
  const legacyRate = emission["rateOverTime"] === undefined ? emission["rate"] : undefined;
  const legacyOverDistance =
    legacyRate !== undefined && numberOf(emission["m_Type"]) === LEGACY_RATE_OVER_DISTANCE;
  return {
    rateOverTime: scalarOf(
      legacyOverDistance ? undefined : (legacyRate ?? emission["rateOverTime"]),
    ),
    rateOverDistance: scalarOf(legacyOverDistance ? legacyRate : emission["rateOverDistance"]),
    bursts:
      emission["m_Bursts"] === undefined
        ? legacyBursts(emission)
        : readBursts(emission["m_Bursts"]),
  };
}

/** The `m_Type` of an emission module before Unity 5.5 that emits per unit travelled. */
const LEGACY_RATE_OVER_DISTANCE = 1;

function readBursts(value: YamlValue): Burst[] {
  return listOf(value).map((burstValue) => {
    const burst = mapOf(burstValue);
    const count =
      burst["countCurve"] !== undefined
        ? scalarOf(burst["countCurve"])
        : rangeOf(numberOf(burst["minCount"]) ?? 0, numberOf(burst["maxCount"]) ?? 0);
    return {
      time: numberOf(burst["time"]) ?? 0,
      count,
      cycles: numberOf(burst["cycleCount"]) ?? 1,
      interval: numberOf(burst["repeatInterval"]) ?? 0.01,
      probability: numberOf(burst["probability"]) ?? 1,
    };
  });
}

/** The bursts of Unity 5.x: up to four, as `time<i>`, `cnt<i>` and `cntmax<i>` fields. */
function legacyBursts(emission: YamlMap): Burst[] {
  const count = Math.min(4, numberOf(emission["m_BurstCount"]) ?? 0);
  return Array.from({ length: count }, (_, index) => {
    const suffix = String(index);
    const min = numberOf(emission[`cnt${suffix}`]) ?? 0;
    return {
      time: numberOf(emission[`time${suffix}`]) ?? 0,
      count: rangeOf(min, numberOf(emission[`cntmax${suffix}`]) ?? min),
      cycles: 1,
      interval: 0.01,
      probability: 1,
    };
  });
}

/** A kill speed, `Infinity` for the one Unity writes for "never". */
function killSpeedOf(value: number | undefined): number {
  return value === undefined || value >= NEVER_KILL_SPEED ? Infinity : value;
}

function readShape(shape: YamlMap, outerScale: Vector3, notes: string[]): ShapeModule {
  const type = numberOf(shape["type"]) ?? 4;
  const kind = SHAPE_KINDS[type];
  if (kind === undefined) {
    notes.push("Shape: a Sprite shape read as a sphere");
  }
  const radius = mapOf(shape["radius"]);
  const arc = mapOf(shape["arc"]);
  if ((numberOf(radius["mode"]) ?? 0) !== 0 || (numberOf(arc["mode"]) ?? 0) !== 0) {
    notes.push("Shape: arc and radius spread modes read as random");
  }
  const [scaleX, scaleY, scaleZ] = vectorOf(shape["m_Scale"], [1, 1, 1]);
  const [outerX, outerY, outerZ] = outerScale;
  const [x, y, z] = positionOf(vectorOf(shape["m_Position"], [0, 0, 0]));
  return {
    kind: kind ?? "sphere",
    radius: numberOf(radius["value"]) ?? 1,
    radiusThickness: SHELL_SHAPES.has(type) ? 0 : (numberOf(shape["radiusThickness"]) ?? 1),
    angle: degrees(numberOf(shape["angle"]) ?? 25),
    arc: degrees(numberOf(arc["value"]) ?? 360),
    length: numberOf(shape["length"]) ?? 5,
    donutRadius: numberOf(shape["donutRadius"]) ?? 0.2,
    transform: {
      position: [x * outerX, y * outerY, z * outerZ],
      rotation: rotationOfEuler(vectorOf(shape["m_Rotation"], [0, 0, 0])),
      scale: [scaleX * outerX, scaleY * outerY, scaleZ * outerZ],
    },
    randomDirection: numberOf(shape["randomDirectionAmount"]) ?? 0,
    sphericalDirection: numberOf(shape["sphericalDirectionAmount"]) ?? 0,
  };
}

function readVector(module: YamlMap): Vector3Module {
  return {
    x: scalarOf(module["x"]),
    y: scalarOf(module["y"]),
    z: negated(scalarOf(module["z"])),
    space: numberOf(module["inWorldSpace"]) === 1 ? "world" : "local",
  };
}

function hasOrbitalOrRadial(velocity: YamlMap): boolean {
  return ["orbitalX", "orbitalY", "orbitalZ", "radial"].some(
    (key) => !isZeroScalar(scalarOf(velocity[key])),
  );
}

/**
 * A size from `module`: its `uniform` field, or its `y` and `z` fields with it as `x` when
 * `separate` (by default `separateAxes`) is set.
 */
function sizeValueOf(
  module: YamlMap,
  uniform: string,
  y: string,
  z: string,
  separate = "separateAxes",
): SizeValue {
  const size = scalarOf(module[uniform]);
  return numberOf(module[separate]) === 1
    ? { kind: "axes", x: size, y: scalarOf(module[y]), z: scalarOf(module[z]) }
    : { kind: "uniform", size };
}

function bySpeedOf<T>(module: YamlMap, value: T): BySpeed<T> {
  const range = mapOf(module["range"]);
  return { value, range: [numberOf(range["x"]) ?? 0, numberOf(range["y"]) ?? 1] };
}

function readInheritVelocity(module: YamlMap): InheritVelocityModule {
  return {
    mode: numberOf(module["m_Mode"]) === 1 ? "current" : "initial",
    multiplier: scalarOf(module["m_Curve"]),
  };
}

/**
 * The collision module, its planes in the system's own space. A plane is the XZ plane of a
 * transform, facing its Y axis.
 */
function readCollision(
  collision: YamlMap,
  context: SystemContext,
  notes: string[],
): CollisionModule {
  const planesMode = (numberOf(collision["type"]) ?? COLLISION_PLANES) === COLLISION_PLANES;
  const references =
    collision["m_Planes"] === undefined
      ? LEGACY_PLANE_FIELDS.map((key) => collision[key])
      : listOf(collision["m_Planes"]);
  const toSystem = matrixOf(context.transform).invert();
  const planes: CollisionPlane[] = [];
  for (const reference of references) {
    const transformId = fileIdOf(reference);
    if (transformId === undefined) {
      continue;
    }
    const world = context.planeMatrixOf(transformId);
    if (world === undefined) {
      notes.push("Collision: a plane outside this file left out");
      continue;
    }
    const local = toSystem.clone().multiply(world);
    const point = new ThreeVector3().setFromMatrixPosition(local);
    const normal = new ThreeVector3(0, 1, 0).transformDirection(local);
    planes.push({ point: [point.x, point.y, point.z], normal: [normal.x, normal.y, normal.z] });
  }
  if (!planesMode) {
    notes.push("Collision: the World mode left out, the particles collide with nothing");
  } else if (planes.length === 0) {
    notes.push("Collision: no planes, the particles collide with nothing");
  }
  return {
    planes: planesMode ? planes : undefined,
    bounce: scalarOf(collision["m_Bounce"], 1),
    dampen: scalarOf(collision["m_Dampen"]),
    lifetimeLoss: scalarOf(collision["m_EnergyLossOnCollision"]),
    minKillSpeed: numberOf(collision["minKillSpeed"]) ?? 0,
    maxKillSpeed: killSpeedOf(numberOf(collision["maxKillSpeed"])),
    radiusScale: numberOf(collision["radiusScale"]) ?? 1,
  };
}

function readTrail(trail: YamlMap): TrailModule {
  return {
    mode: numberOf(trail["mode"]) === 1 ? "ribbon" : "particles",
    ratio: numberOf(trail["ratio"]) ?? 1,
    lifetime: scalarOf(trail["lifetime"], 1),
    minVertexDistance: numberOf(trail["minVertexDistance"]) ?? 0.2,
    dieWithParticles: numberOf(trail["dieWithParticles"]) !== 0,
    sizeAffectsWidth: numberOf(trail["sizeAffectsWidth"]) !== 0,
    inheritParticleColor: numberOf(trail["inheritParticleColor"]) !== 0,
    colorOverLifetime: colorValueOf(trail["colorOverLifetime"]),
    widthOverTrail: scalarOf(trail["widthOverTrail"], 1),
    colorOverTrail: colorValueOf(trail["colorOverTrail"]),
  };
}

function readNoise(noise: YamlMap): NoiseModule {
  return {
    strength: scalarOf(noise["strength"]),
    frequency: numberOf(noise["frequency"]) ?? 0.5,
    scrollSpeed: scalarOf(noise["scrollSpeed"]),
    octaves: numberOf(noise["octaves"]) ?? 1,
  };
}

function readTextureSheet(uv: YamlMap, notes: string[]): TextureSheetModule {
  if (numberOf(uv["mode"]) === 1) {
    notes.push("Texture Sheet Animation: sprite mode read as one frame");
  }
  if ((numberOf(uv["timeMode"]) ?? 0) !== 0) {
    notes.push("Texture Sheet Animation: frames by speed or FPS read as over the lifetime");
  }
  return {
    tilesX: Math.max(1, numberOf(uv["tilesX"]) ?? 1),
    tilesY: Math.max(1, numberOf(uv["tilesY"]) ?? 1),
    singleRow: numberOf(uv["animationType"]) === 1,
    frameOverTime: scalarOf(uv["frameOverTime"]),
    startFrame: scalarOf(uv["startFrame"]),
    cycles: numberOf(uv["cycles"]) ?? 1,
  };
}

function readSubEmitters(sub: YamlMap, context: SystemContext): SubEmitter[] {
  const subEmitters: SubEmitter[] = [];
  for (const entryValue of listOf(sub["subEmitters"])) {
    const entry = mapOf(entryValue);
    const target = fileIdOf(entry["emitter"]);
    const systemId = target === undefined ? undefined : context.systemIdOf(target);
    if (systemId === undefined) {
      continue;
    }
    const properties = numberOf(entry["properties"]) ?? 0;
    subEmitters.push({
      systemId,
      trigger: SUB_EMITTER_TRIGGERS[numberOf(entry["type"]) ?? 0] ?? "birth",
      inheritColor: (properties & 1) !== 0,
      inheritSize: (properties & 2) !== 0,
      inheritRotation: (properties & 4) !== 0,
      inheritLifetime: (properties & 8) !== 0,
    });
  }
  return subEmitters;
}

/** The renderer, `undefined` when there is none, it is off, or it draws only trails. */
function readRenderer(
  renderer: YamlMap | undefined,
  context: SystemContext,
  notes: string[],
): RendererModule | undefined {
  if (renderer === undefined || numberOf(renderer["m_Enabled"]) === 0) {
    notes.push("Renderer: off, nothing is drawn");
    return undefined;
  }
  const modeNumber = numberOf(renderer["m_RenderMode"]) ?? 0;
  const drawsParticles = modeNumber !== RENDER_MODE_NONE;
  if (!drawsParticles) {
    notes.push("Renderer: Render Mode None, the particles are not drawn");
  }
  const mode = RENDER_MODES[modeNumber] ?? "billboard";
  const [materialReference, trailMaterialReference] = listOf(renderer["m_Materials"]).map(
    referenceOf,
  );
  const resolve = (
    reference: UnityReference | undefined,
    label: string,
  ): ParticleMaterial | undefined => {
    const material = reference === undefined ? undefined : context.resolveMaterial(reference);
    if (reference !== undefined && material === undefined) {
      notes.push(`Renderer: ${label} not found, drawn untextured`);
    }
    return material;
  };
  return {
    mode,
    drawsParticles,
    material: drawsParticles ? resolve(materialReference, "material") : undefined,
    trailMaterial: resolve(trailMaterialReference, "trail material"),
    velocityScale: numberOf(renderer["m_VelocityScale"]) ?? 0,
    lengthScale: numberOf(renderer["m_LengthScale"]) ?? 2,
  };
}

/**
 * A Unity `MinMaxCurve`, or a plain number as older Unity versions write some of them, `missing`
 * for a field those versions do not write.
 */
export function scalarOf(value: YamlValue | undefined, missing = 0): Scalar {
  if (value === undefined) {
    return { kind: "constant", value: missing };
  }
  const plain = numberOf(value);
  if (plain !== undefined) {
    return { kind: "constant", value: plain };
  }
  const curve = mapOf(value);
  const scalar = numberOf(curve["scalar"]) ?? 0;
  switch (numberOf(curve["minMaxState"]) ?? 0) {
    case 1:
      return { kind: "curve", curve: curveOf(curve["maxCurve"]), scale: scalar };
    case 2:
      return {
        kind: "curveRange",
        min: curveOf(curve["minCurve"]),
        max: curveOf(curve["maxCurve"]),
        scale: scalar,
      };
    case 3:
      return rangeOf(numberOf(curve["minScalar"]) ?? 0, scalar);
    default:
      return { kind: "constant", value: scalar };
  }
}

/** A Unity `AnimationCurve`. */
function curveOf(value: YamlValue | undefined): Curve {
  return listOf(mapOf(value)["m_Curve"]).map((keyValue) => {
    const key = mapOf(keyValue);
    return {
      time: numberOf(key["time"]) ?? 0,
      value: numberOf(key["value"]) ?? 0,
      inSlope: numberOf(key["inSlope"]) ?? 0,
      outSlope: numberOf(key["outSlope"]) ?? 0,
    };
  });
}

/** A Unity `MinMaxGradient`. */
export function colorValueOf(value: YamlValue | undefined): ColorValue {
  const gradient = mapOf(value);
  const maxColor = colorOf(gradient["maxColor"]);
  switch (numberOf(gradient["minMaxState"]) ?? 0) {
    case 1:
      return { kind: "gradient", gradient: gradientOf(gradient["maxGradient"]) };
    case 2:
      return { kind: "colorRange", min: colorOf(gradient["minColor"]), max: maxColor };
    case 3:
      return {
        kind: "gradientRange",
        min: gradientOf(gradient["minGradient"]),
        max: gradientOf(gradient["maxGradient"]),
      };
    case 4:
      return { kind: "randomColor", gradient: gradientOf(gradient["maxGradient"]) };
    default:
      return { kind: "color", color: maxColor };
  }
}

/** A Unity `Gradient`: up to eight color and alpha keys, their times in sixteen bits. */
function gradientOf(value: YamlValue | undefined): Gradient {
  const gradient = mapOf(value);
  const colorCount = numberOf(gradient["m_NumColorKeys"]) ?? 2;
  const alphaCount = numberOf(gradient["m_NumAlphaKeys"]) ?? 2;
  const keyTime = (key: string): number => (numberOf(gradient[key]) ?? 0) / 65535;
  return {
    colorKeys: Array.from({ length: colorCount }, (_, index) => ({
      time: keyTime(`ctime${String(index)}`),
      color: colorOf(gradient[`key${String(index)}`]),
    })),
    alphaKeys: Array.from({ length: alphaCount }, (_, index) => ({
      time: keyTime(`atime${String(index)}`),
      alpha: colorOf(gradient[`key${String(index)}`])[3],
    })),
    fixed: numberOf(gradient["m_Mode"]) === 1,
  };
}

function transformOfFields(fields: YamlMap): Transform {
  const rotation = mapOf(fields["m_LocalRotation"]);
  return {
    position: positionOf(vectorOf(fields["m_LocalPosition"], [0, 0, 0])),
    rotation: [
      -(numberOf(rotation["x"]) ?? 0),
      -(numberOf(rotation["y"]) ?? 0),
      numberOf(rotation["z"]) ?? 0,
      numberOf(rotation["w"]) ?? 1,
    ],
    scale: vectorOf(fields["m_LocalScale"], [1, 1, 1]),
  };
}

function matrixOf(transform: Transform): Matrix4 {
  return new Matrix4().compose(
    new ThreeVector3(...transform.position),
    new ThreeQuaternion(...transform.rotation),
    new ThreeVector3(...transform.scale),
  );
}

function transformOfMatrix(matrix: Matrix4): Transform {
  const position = new ThreeVector3();
  const rotation = new ThreeQuaternion();
  const scale = new ThreeVector3();
  matrix.decompose(position, rotation, scale);
  return {
    position: [position.x, position.y, position.z],
    rotation: [rotation.x, rotation.y, rotation.z, rotation.w],
    scale: [scale.x, scale.y, scale.z],
  };
}

/** A Unity position in the editor's space. */
function positionOf([x, y, z]: Vector3): Vector3 {
  return [x, y, -z];
}

/** Unity Euler angles in degrees (Z, then X, then Y) as a rotation in the editor's space. */
function rotationOfEuler([x, y, z]: Vector3): Quaternion {
  const rotation = new ThreeQuaternion().setFromEuler(
    new Euler(degrees(x), degrees(y), degrees(z), "YXZ"),
  );
  return [-rotation.x, -rotation.y, rotation.z, rotation.w];
}

function degrees(value: number): number {
  return (value * Math.PI) / 180;
}

function negated(scalar: Scalar): Scalar {
  return scaledScalar(scalar, -1);
}

function rangeOf(min: number, max: number): Scalar {
  return min === max ? { kind: "constant", value: max } : { kind: "range", min, max };
}
