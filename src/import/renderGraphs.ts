/**
 * The render and trail graphs of one imported particle system: how its particles and trails are
 * sized, turned, colored, textured and blended.
 */

import { FX_TRAIL_MAX_FRAMES } from "sparcoon/editor";

import type { EditorGraph } from "../domain/graphModel";
import { GraphKind } from "../domain/nodePalette";
import { RENDER_MODE_PARAM_KEY } from "../domain/renderMode";
import { RENDER_DRAW_PARTICLES_PARAM } from "../domain/sinkMeta";
import {
  MIN_TRAIL_INTERVAL,
  TRAIL_FRAMES_PARAM_KEY,
  TRAIL_INTERVAL_PARAM_KEY,
} from "../domain/stripSinks";
import { FX_VECTOR_COMPONENTS } from "../engine/core/socket/FXValueType";
import {
  GraphBuilder,
  type InputValue,
  type SaltSource,
  socket,
  type SocketRef,
} from "./graphBuilder";
import { START_COLOR, START_ROTATION, START_SIZE, type SystemGraphContext } from "./graphContext";
import {
  added,
  asSocket,
  type Axes,
  birthValue,
  colorAt,
  colorAtBirth,
  isOneSize,
  lifeValue,
  multiplied,
  multipliedColor,
  type Note,
  renderSpeed,
  sizeAxes,
  speedRatio,
  valueAt,
  velocityAttribute,
} from "./graphValues";
import type {
  BlendMode,
  ParticleMaterial,
  ParticleSystem,
  TextureSheetModule,
  TrailModule,
} from "./particleModel";
import { isZeroScalar, linearColor, scalarBounds, scalarMean } from "./values";

/** The points a trail is sampled at per second, at most. */
const TRAIL_SAMPLE_RATE = 30;

export function renderGraphOf(
  system: ParticleSystem,
  context: SystemGraphContext,
  nextSalt: SaltSource,
): EditorGraph {
  const builder = new GraphBuilder(GraphKind.Render, context.nextId, nextSalt);
  const renderer = system.renderer;
  const mode = renderer?.mode ?? "billboard";

  builder.section("Size");
  const [sizeX, sizeY, sizeZ] = particleSize(builder, system, context);

  builder.section("Rotation");
  let roll = startRotation(builder, system, context);
  const spin = system.rotationOverLifetime;
  if (spin !== undefined && !isZeroScalar(spin)) {
    if (spin.kind === "curve" || spin.kind === "curveRange") {
      context.note("Rotation over Lifetime: a curve read as its mean angular velocity");
    }
    const rate = spin.kind === "range" ? builder.random(spin.min, spin.max) : scalarMean(spin);
    roll = turnedOverAge(builder, roll, rate);
  }
  const bySpeed = system.rotationBySpeed;
  if (bySpeed !== undefined && !isZeroScalar(bySpeed.value)) {
    context.note(
      "Rotation by Speed: the angular velocity at the current speed applied since birth",
    );
    const ratio = speedRatio(builder, renderSpeed(builder), bySpeed);
    roll = turnedOverAge(
      builder,
      roll,
      valueAt(builder, bySpeed.value, () => ratio),
    );
  }

  builder.section(`Render Mode: ${mode}`);
  let rotation: SocketRef;
  let length = sizeY;
  switch (mode) {
    case "stretched": {
      const velocity = velocityAttribute(builder);
      rotation = builder.value(
        "align-to-velocity",
        { velocity },
        { axis: "y", cameraAxis: "z", cameraModel: "point" },
      );
      length = builder.value("add-scaled-vector", {
        a: multiplied(builder, sizeY, renderer?.lengthScale ?? 2),
        b: builder.value("length", { v: velocity }),
        scale: renderer?.velocityScale ?? 0,
      });
      break;
    }
    case "horizontal":
      rotation = builder.value("euler-to-rotation", {
        angles: builder.value("combine", { x: -Math.PI / 2, y: 0, z: roll }, { type: "vec3" }),
      });
      break;
    case "vertical":
      rotation = builder.value("matrix-multiply", {
        a: builder.value("look-at-camera", {}, { axis: "y" }),
        b: builder.value("rotation-matrix", { axis: [0, 0, 1], angle: roll }),
      });
      break;
    case "mesh":
      context.note("Renderer: mesh particles drawn as billboards");
      rotation = builder.value("look-at-camera", { roll });
      break;
    case "billboard":
      rotation = builder.value("look-at-camera", { roll });
  }
  builder.bind(
    "particleTransform",
    builder.value("compose-transform", {
      rotation,
      scale: builder.value("combine", { x: sizeX, y: length, z: sizeZ }, { type: "vec3" }),
    }),
  );

  builder.section("Color");
  const material = renderer?.material;
  const color = materialColor(builder, particleColor(builder, system, context), material);

  builder.section("Texture");
  let surface: SocketRef;
  if (context.textureName === undefined) {
    surface = builder.value("spherical-clip", { color, innerRadius: 0 }, {}, "color");
  } else {
    const sheet = system.textureSheet;
    const uv = materialUv(
      builder,
      sheet === undefined || sheet.tilesX * sheet.tilesY <= 1
        ? undefined
        : sheetUv(builder, sheet, context.note),
      material,
    );
    surface = multipliedColor(builder, textureAt(builder, context.textureName, uv), color);
  }
  const blend = bindSurface(builder, surface, material, "Material", context.note);

  return builder.build([
    {
      id: "out",
      type: "$out",
      parameters: {
        geometry: "plane",
        [RENDER_MODE_PARAM_KEY]: blend === "opaque" ? "opaque" : "blending",
        [RENDER_DRAW_PARTICLES_PARAM]: renderer?.drawsParticles === true,
      },
    },
  ]);
}

/**
 * The trail graph of `system`, `undefined` for one without trails. Its points are recorded at
 * most 30 times a second, over as long as a point stays on the trail.
 */
export function trailGraphOf(
  system: ParticleSystem,
  context: SystemGraphContext,
  nextSalt: SaltSource,
): EditorGraph | undefined {
  const trail = system.trail;
  if (trail === undefined || system.renderer === undefined) {
    return undefined;
  }
  const seconds = scalarMean(trail.lifetime) * scalarMean(system.main.startLifetime);
  if (seconds <= 0) {
    return undefined;
  }
  noteTrail(trail, context.note);
  const frames = Math.min(
    FX_TRAIL_MAX_FRAMES,
    Math.max(2, Math.ceil(seconds * TRAIL_SAMPLE_RATE) + 1),
  );
  const builder = new GraphBuilder(GraphKind.Render, context.nextId, nextSalt);
  const along = (): SocketRef =>
    socket(builder.add("split", { v: builder.value("uv", {}, {}, "uv") }), "x");

  builder.section("Trail Width");
  let width = valueAt(builder, trail.widthOverTrail, along, "trailWidth");
  if (trail.sizeAffectsWidth) {
    width = multiplied(builder, width, particleSize(builder, system, context)[0]);
  }
  builder.bind("width", asSocket(builder, width, "float"));

  builder.section("Trail Color");
  let color: InputValue = colorAt(builder, trail.colorOverTrail, along, context.note, "trailColor");
  color = multipliedColor(
    builder,
    color,
    colorAt(
      builder,
      trail.colorOverLifetime,
      () => builder.value("life-ratio"),
      context.note,
      "trailLifeColor",
    ),
  );
  if (trail.inheritParticleColor) {
    color = multipliedColor(builder, color, particleColor(builder, system, context));
  }
  const material = system.renderer.trailMaterial;
  color = materialColor(builder, color, material);
  let surface: SocketRef;
  if (context.trailTextureName === undefined) {
    surface = asSocket(builder, color, "vec4");
  } else {
    surface = multipliedColor(
      builder,
      textureAt(builder, context.trailTextureName, materialUv(builder, undefined, material)),
      color,
    );
  }
  const blend = bindSurface(builder, surface, material, "Trail material", context.note);

  return builder.build([
    {
      id: "out",
      type: "$out",
      parameters: {
        [RENDER_MODE_PARAM_KEY]: blend === "opaque" ? "opaque" : "blending",
        [TRAIL_FRAMES_PARAM_KEY]: frames,
        [TRAIL_INTERVAL_PARAM_KEY]: Math.max(MIN_TRAIL_INTERVAL, seconds / (frames - 1)),
      },
    },
  ]);
}

function noteTrail(trail: TrailModule, note: Note): void {
  if (trail.mode === "ribbon") {
    note("Trails: the Ribbon mode drawn as a trail behind each particle");
  }
  if (trail.ratio < 1) {
    note("Trails: a ratio below 1 read as every particle");
  }
  if (!trail.dieWithParticles) {
    note("Trails: a trail ends with its particle");
  }
  if (trail.lifetime.kind !== "constant") {
    note("Trails: a varying lifetime read as its mean");
  }
  note(
    "Trails: points recorded by time, not by Minimum Vertex Distance, each keeping the particle's color and size of that moment",
  );
}

/** A particle's size on each axis: its start size, over its life and by its speed. */
function particleSize(
  builder: GraphBuilder,
  system: ParticleSystem,
  context: SystemGraphContext,
): Axes {
  let axes: Axes;
  if (context.stored.size) {
    const parts = builder.add("split", {
      v: builder.value("custom-attribute", {}, { type: "vec3", name: START_SIZE }, "value"),
    });
    axes = [socket(parts, "x"), socket(parts, "y"), socket(parts, "z")];
  } else {
    axes = sizeAxes(system.main.startSize, (scalar, axis) =>
      birthValue(builder, scalar, "Start Size", context.note, `${START_SIZE}${axis}`),
    );
  }
  const overLife = system.sizeOverLifetime;
  if (overLife !== undefined && !isOneSize(overLife)) {
    axes = timesAxes(
      builder,
      axes,
      sizeAxes(overLife, (scalar, axis) => lifeValue(builder, scalar, `sizeOverLifetime${axis}`)),
    );
  }
  const bySpeed = system.sizeBySpeed;
  if (bySpeed !== undefined && !isOneSize(bySpeed.value)) {
    const ratio = speedRatio(builder, renderSpeed(builder), bySpeed);
    axes = timesAxes(
      builder,
      axes,
      sizeAxes(bySpeed.value, (scalar, axis) =>
        valueAt(builder, scalar, () => ratio, `sizeBySpeed${axis}`),
      ),
    );
  }
  /** An emitter-space particle is drawn through the emitter's matrix, which scales it already. */
  const [scaleX, scaleY, scaleZ] = system.transform.scale;
  const emitterScale = (scaleX + scaleY + scaleZ) / 3;
  if (system.main.simulationSpace === "world" && Math.abs(emitterScale - 1) > 1e-6) {
    axes = timesAxes(builder, axes, [emitterScale, emitterScale, emitterScale]);
  }
  return axes;
}

function timesAxes(builder: GraphBuilder, axes: Axes, by: Axes): Axes {
  if (axes[0] === axes[1] && axes[1] === axes[2] && by[0] === by[1] && by[1] === by[2]) {
    const value = multiplied(builder, axes[0], by[0]);
    return [value, value, value];
  }
  return [
    multiplied(builder, axes[0], by[0]),
    multiplied(builder, axes[1], by[1]),
    multiplied(builder, axes[2], by[2]),
  ];
}

function startRotation(
  builder: GraphBuilder,
  system: ParticleSystem,
  context: SystemGraphContext,
): InputValue {
  if (context.stored.rotation) {
    return builder.value("custom-attribute", {}, { type: "float", name: START_ROTATION }, "value");
  }
  return birthValue(
    builder,
    system.main.startRotation,
    "Start Rotation",
    context.note,
    START_ROTATION,
  );
}

/** `roll` turned at `rate` radians a second since birth. */
function turnedOverAge(builder: GraphBuilder, roll: InputValue, rate: InputValue): InputValue {
  return added(
    builder,
    roll,
    multiplied(builder, rate, builder.value("builtin-attribute", {}, {}, "age")),
  );
}

/** A particle's color, linear: its start color, over its life and by its speed. */
function particleColor(
  builder: GraphBuilder,
  system: ParticleSystem,
  context: SystemGraphContext,
): InputValue {
  let color: InputValue = context.stored.color
    ? builder.value("custom-attribute", {}, { type: "vec4", name: START_COLOR }, "value")
    : colorAtBirth(builder, system.main.startColor, context.note, START_COLOR);
  if (system.colorOverLifetime !== undefined) {
    color = multipliedColor(
      builder,
      color,
      colorAt(
        builder,
        system.colorOverLifetime,
        () => builder.value("life-ratio"),
        context.note,
        "colorOverLifetime",
      ),
    );
  }
  const bySpeed = system.colorBySpeed;
  if (bySpeed !== undefined) {
    const ratio = speedRatio(builder, renderSpeed(builder), bySpeed);
    color = multipliedColor(
      builder,
      color,
      colorAt(builder, bySpeed.value, () => ratio, context.note, "colorBySpeed"),
    );
  }
  return color;
}

/**
 * `color` as `material` draws it: multiplied by its tint, and for a premultiplied material by its
 * own alpha, as premultiplied particle shaders multiply the particle's color.
 */
function materialColor(
  builder: GraphBuilder,
  color: InputValue,
  material: ParticleMaterial | undefined,
): InputValue {
  let tinted = color;
  if (material?.tint.some((channel) => channel !== 1) === true) {
    tinted = multipliedColor(builder, tinted, [...linearColor(material.tint)]);
  }
  if (material?.blend !== "premultiplied") {
    return tinted;
  }
  if (Array.isArray(tinted)) {
    const alpha = tinted[3] ?? 1;
    return tinted.map((channel) => channel * alpha);
  }
  return builder.value("add-scaled-vector", {
    a: [0, 0, 0, 0],
    b: tinted,
    scale: socket(builder.add("split", { v: tinted }), "w"),
  });
}

/**
 * The texture coordinate `material` samples its texture at: `uv`, the particle's own when
 * `undefined`, scaled and offset as the material says. `undefined` when that is the particle's own.
 */
function materialUv(
  builder: GraphBuilder,
  uv: SocketRef | undefined,
  material: ParticleMaterial | undefined,
): SocketRef | undefined {
  const scale = material?.textureScale ?? [1, 1];
  const offset = material?.textureOffset ?? [0, 0];
  if (scale[0] === 1 && scale[1] === 1 && offset[0] === 0 && offset[1] === 0) {
    return uv;
  }
  return builder.value(
    "tile-uv",
    { ...(uv === undefined ? {} : { uv }), tiles: [...scale], offset: [...offset] },
    {},
    "uv",
  );
}

/** The texture `name` sampled at `uv`, at the particle's own when `undefined`. */
function textureAt(builder: GraphBuilder, name: string, uv: SocketRef | undefined): SocketRef {
  return builder.value("texture", uv === undefined ? {} : { uv }, { name }, "color");
}

/**
 * Binds `surface` as the sink's albedo and additivity for the blend of `material` (alpha blending
 * without one), and returns that blend.
 */
function bindSurface(
  builder: GraphBuilder,
  surface: SocketRef,
  material: ParticleMaterial | undefined,
  label: string,
  note: Note,
): BlendMode {
  if (material?.customShader !== undefined) {
    note(`${label}: the shader "${material.customShader}" read as its texture and blend`);
  }
  const blend = material?.blend ?? "alpha";
  if (blend === "multiply") {
    note(`${label}: multiply blending drawn as alpha blending`);
  }
  if (blend === "premultiplied") {
    bindPremultiplied(builder, surface);
    return blend;
  }
  builder.bind("albedo", surface);
  if (blend !== "opaque") {
    builder.bind(
      "additivity",
      builder.value("constant", { value: blend === "additive" ? 1 : 0 }, { type: "float" }),
    );
  }
  return blend;
}

/**
 * A color multiplied by its alpha already, `c` with alpha `a`, drawn as it blends: over what is
 * behind it as `c + (1 - a) * behind`. The sink multiplies its albedo by its alpha `A` and adds a
 * fraction of it, so the albedo is `(c / A, A)` with `A = max(a, c.r, c.g, c.b)`, and the
 * additivity `1 - a / A`.
 */
function bindPremultiplied(builder: GraphBuilder, surface: SocketRef): void {
  const parts = builder.add("split", { v: surface });
  const [red, green, blue, alpha] = FX_VECTOR_COMPONENTS.map((key) => socket(parts, key));
  const maximum = (a: InputValue, b: InputValue): SocketRef =>
    builder.value("binary-op", { a, b }, { op: "max" });
  const opacity = maximum(
    maximum(maximum(alpha ?? 0, red ?? 0), maximum(green ?? 0, blue ?? 0)),
    1e-4,
  );
  const divided = (channel: InputValue): SocketRef =>
    builder.value("binary-op", { a: channel, b: opacity }, { op: "divide" });
  builder.bind(
    "albedo",
    builder.value(
      "combine",
      { x: divided(red ?? 0), y: divided(green ?? 0), z: divided(blue ?? 0), w: opacity },
      { type: "vec4" },
    ),
  );
  builder.bind(
    "additivity",
    builder.value("unary-op", { x: divided(alpha ?? 0) }, { op: "one-minus" }),
  );
}

/** The sheet cell a particle shows over its life, its frames cycled `cycles` times. */
function sheetUv(builder: GraphBuilder, sheet: TextureSheetModule, note: Note): SocketRef {
  if (sheet.singleRow) {
    note("Texture Sheet Animation: a single row read as the whole sheet");
  }
  let frame = lifeValue(builder, sheet.frameOverTime, "frameOverTime");
  if (sheet.cycles !== 1) {
    frame = multiplied(builder, frame, sheet.cycles);
  }
  if (!isZeroScalar(sheet.startFrame)) {
    const [low, high] = scalarBounds(sheet.startFrame);
    frame = builder.value("binary-op", {
      a: frame,
      b: low === high ? low : builder.random(low, high, "startFrame"),
    });
  }
  return builder.value(
    "animated-texture",
    { lifetimeRatio: frame, columns: sheet.tilesX, rows: sheet.tilesY, frames: 0 },
    { loop: sheet.cycles !== 1 || !isZeroScalar(sheet.startFrame) },
    "uvFrame",
  );
}
