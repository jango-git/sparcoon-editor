/**
 * The behavior graph of one imported particle system: where its particles are born, what they
 * start with and take from the particle that fired them, and how they move, collide and die.
 */

import { FX_FBM_MAX_OCTAVES } from "sparcoon/helpers";

import type { EditorGraph } from "../domain/graphModel";
import { GraphKind } from "../domain/nodePalette";
import { signalSlot, UPDATE_SIGNALS_PARAM } from "../domain/sinkMeta";
import {
  GraphBuilder,
  type InputValue,
  type SaltSource,
  socket,
  type SocketRef,
} from "./graphBuilder";
import {
  COLLISION_SIGNAL,
  LIFE_LEFT,
  START_COLOR,
  START_ROTATION,
  START_SIZE,
  type SystemGraphContext,
} from "./graphContext";
import {
  added,
  asSocket,
  birthBounds,
  birthValue,
  colorAtBirth,
  isOne,
  isZeroVector,
  lifeValue,
  localToWorld,
  multiplied,
  oneMinus,
  pointToWorld,
  sizeAxes,
  sizeScalars,
  vectorIn,
  velocityAttribute,
} from "./graphValues";
import type {
  CollisionModule,
  LimitVelocityModule,
  ParticleSystem,
  SimulationSpace,
} from "./particleModel";
import { shapeOf } from "./shapeGraph";
import { isZeroScalar, scalarBounds, scalarMean } from "./values";

/** The source engine's gravity, down. */
const GRAVITY = 9.81;
/** The frame rate Limit Velocity's dampen is given per: its fraction of the excess goes each frame. */
const DAMPEN_FRAME_RATE = 30;

export function behaviorGraphOf(
  system: ParticleSystem,
  context: SystemGraphContext,
  nextSalt: SaltSource,
): EditorGraph {
  const builder = new GraphBuilder(GraphKind.Behavior, context.nextId, nextSalt);
  const space = system.main.simulationSpace;
  builder.attribute("velocity", "vec3");

  builder.section(`Shape: ${system.shape?.kind ?? "point"}`);
  const shape = shapeOf(builder, system.shape, context.note);
  const toSimulation = space === "world";
  const position = toSimulation
    ? pointToWorld(builder, shape.position)
    : asSocket(builder, shape.position);
  const direction = toSimulation ? localToWorld(builder, shape.direction) : shape.direction;
  builder.bind("position", position, "spawn");

  bindLifetime(builder, system, context);
  bindStartVelocity(builder, system, context, direction);
  bindStarts(builder, system, context);

  let velocity = velocityAttribute(builder);
  const forced = forcedVelocity(builder, system, context, velocity);
  velocity = forced ?? velocity;
  const collision = collidedVelocity(builder, system, context, velocity);
  velocity = collision?.velocity ?? velocity;
  if (forced !== undefined || collision !== undefined) {
    builder.bind("attr:velocity", velocity, "update");
  }
  if (collision !== undefined) {
    bindCollisionEnd(builder, collision, context);
  }

  builder.section("Motion");
  builder.bind(
    "position",
    builder.value(
      "integrate-motion",
      { velocity: motionOf(builder, system, velocity) },
      {},
      "position",
    ),
    "update",
  );

  if (context.handsOver.has("lifetime")) {
    builder.section("Life Left");
    builder.attribute(LIFE_LEFT, "float");
    builder.bind(`attr:${LIFE_LEFT}`, asSocket(builder, 1, "float"), "spawn");
    builder.bind(
      `attr:${LIFE_LEFT}`,
      asSocket(builder, oneMinus(builder, builder.value("life-ratio")), "float"),
      "update",
    );
  }

  return builder.build([
    {
      id: "out:spawn",
      type: "$spawn",
      parameters: {
        tryGpuSimulation: true,
        expectedCapacity: context.capacity,
        simulationSpace: space === "world" ? "world" : "emitter",
      },
    },
    {
      id: "out:update",
      type: "$update",
      parameters:
        context.signalsCollision && collision !== undefined
          ? { [UPDATE_SIGNALS_PARAM]: [COLLISION_SIGNAL] }
          : {},
    },
  ]);
}

/** A value the particle that fired this one handed over, `fallback` for a particle no one fired. */
function inherited(
  builder: GraphBuilder,
  name: string,
  type: string,
  fallback: number | readonly number[],
): SocketRef {
  return builder.value(
    "inherited-attribute",
    {},
    { source: "attribute", name, type, value: fallback },
    "value",
  );
}

function bindLifetime(
  builder: GraphBuilder,
  system: ParticleSystem,
  context: SystemGraphContext,
): void {
  builder.section("Start Lifetime");
  const scalar = system.main.startLifetime;
  const [min, max] =
    context.tracks?.range(builder, scalar, "startLifetime") ??
    birthBounds(scalar, "Start Lifetime", context.note);
  let lifetime: InputValue = builder.value("lifetime", { min, max }, {}, "value");
  if (context.inherits.has("lifetime")) {
    lifetime = multiplied(builder, lifetime, inherited(builder, LIFE_LEFT, "float", 1));
  }
  builder.bind("lifetime", asSocket(builder, lifetime, "float"), "spawn");
}

function bindStartVelocity(
  builder: GraphBuilder,
  system: ParticleSystem,
  context: SystemGraphContext,
  direction: InputValue,
): void {
  builder.section("Start Speed");
  const scalar = system.main.startSpeed;
  const range = context.tracks?.range(builder, scalar, "startSpeed");
  let velocity = builder.value(
    "initial-velocity",
    {
      direction,
      speed:
        range === undefined
          ? [...birthBounds(scalar, "Start Speed", context.note)]
          : builder.value("combine", { x: range[0], y: range[1] }, { type: "vec2" }),
    },
    {},
    "velocity",
  );
  const inherit = system.inheritVelocity;
  if (inherit?.mode === "initial" && !isZeroScalar(inherit.multiplier)) {
    builder.section("Inherit Velocity");
    velocity = builder.value("add-scaled-vector", {
      a: velocity,
      b: builder.value("object-velocity"),
      scale: lifeValue(builder, inherit.multiplier),
    });
  }
  builder.bind("attr:velocity", velocity, "spawn");
}

/** Stores the start values the other graphs of the system or the particles it fires read. */
function bindStarts(
  builder: GraphBuilder,
  system: ParticleSystem,
  context: SystemGraphContext,
): void {
  const stored = context.stored;
  const { main } = system;
  if ([...context.inherits].some((value) => value !== "lifetime")) {
    context.note(
      "inherits the start color, size and rotation of the particle that fired it, not their current values",
    );
  }
  if (stored.color) {
    builder.section("Start Color");
    builder.attribute(START_COLOR, "vec4");
    let color = colorAtBirth(builder, main.startColor, context.note, START_COLOR);
    if (context.inherits.has("color")) {
      color = multiplied(builder, color, inherited(builder, START_COLOR, "vec4", [1, 1, 1, 1]));
    }
    builder.bind(`attr:${START_COLOR}`, asSocket(builder, color, "vec4"), "spawn");
  }
  if (stored.size) {
    builder.section("Start Size");
    builder.attribute(START_SIZE, "vec3");
    const [x, y, z] = sizeAxes(
      main.startSize,
      (scalar, axis) =>
        context.tracks?.value(builder, scalar, `startSize${axis.toUpperCase()}`, START_SIZE) ??
        birthValue(builder, scalar, "Start Size", context.note, `${START_SIZE}${axis}`),
    );
    let size: InputValue = builder.value("combine", { x, y, z }, { type: "vec3" });
    if (context.inherits.has("size")) {
      size = multiplied(builder, size, inherited(builder, START_SIZE, "vec3", [1, 1, 1]));
    }
    builder.bind(`attr:${START_SIZE}`, asSocket(builder, size), "spawn");
  }
  if (stored.rotation) {
    builder.section("Start Rotation");
    builder.attribute(START_ROTATION, "float");
    let rotation = birthValue(builder, main.startRotation, "Start Rotation", context.note);
    if (context.inherits.has("rotation")) {
      rotation = added(builder, rotation, inherited(builder, START_ROTATION, "float", 0));
    }
    builder.bind(`attr:${START_ROTATION}`, asSocket(builder, rotation, "float"), "spawn");
  }
}

/** `velocity` after gravity, forces, noise and the speed limit, or `undefined` if none acts. */
function forcedVelocity(
  builder: GraphBuilder,
  system: ParticleSystem,
  context: SystemGraphContext,
  start: SocketRef,
): SocketRef | undefined {
  const space = system.main.simulationSpace;
  let velocity = start;
  let changed = false;
  const gravity = gravityOf(builder, system, context);
  if (gravity !== undefined) {
    velocity = builder.value("gravity", { velocity, acceleration: gravity }, {}, "velocity");
    changed = true;
  }
  const force = system.forceOverLifetime;
  if (force !== undefined && !isZeroVector(force)) {
    builder.section("Force over Lifetime");
    velocity = builder.value("add-scaled-vector", {
      a: velocity,
      b: vectorIn(builder, force, space),
      scale: builder.value("delta-time"),
    });
    changed = true;
  }
  const noise = system.noise;
  if (noise !== undefined && !isZeroScalar(noise.strength)) {
    builder.section("Noise");
    if (!isZeroScalar(noise.scrollSpeed)) {
      context.note("Noise: scrolls with the particle's age, not the system's time");
    }
    if (noise.scrollSpeed.kind !== "constant" || noise.strength.kind !== "constant") {
      context.note("Noise: a varying strength or scroll speed read as its mean");
    }
    velocity = builder.value(
      "turbulence",
      {
        velocity,
        amplitude: scalarMean(noise.strength),
        frequency: noise.frequency,
        octaves: Math.min(FX_FBM_MAX_OCTAVES, Math.max(1, noise.octaves)),
        time: multiplied(
          builder,
          builder.value("builtin-attribute", {}, {}, "age"),
          scalarMean(noise.scrollSpeed),
        ),
      },
      {},
      "velocity",
    );
    changed = true;
  }
  const limit = system.limitVelocity;
  if (limit !== undefined) {
    builder.section("Limit Velocity");
    velocity = limitedVelocity(builder, velocity, limit, context);
    changed = true;
  }
  return changed ? velocity : undefined;
}

/** The gravity acceleration in the simulation space, `undefined` for none. */
function gravityOf(
  builder: GraphBuilder,
  system: ParticleSystem,
  context: SystemGraphContext,
): InputValue | undefined {
  const scalar = system.main.gravityModifier;
  if (isZeroScalar(scalar)) {
    return undefined;
  }
  builder.section("Gravity");
  const down = (amount: number): SocketRef =>
    builder.value("from-world", { value: [0, -GRAVITY * amount, 0] }, { kind: "direction" });
  if (scalar.kind === "constant") {
    return down(scalar.value);
  }
  if (scalar.kind === "range") {
    return builder.value("add-scaled-vector", {
      a: [0, 0, 0],
      b: down(1),
      scale: builder.random(scalar.min, scalar.max),
    });
  }
  const modifier = context.tracks?.value(builder, scalar, "gravityModifier");
  if (modifier === undefined) {
    context.note("Gravity Modifier: a curve read as its mean");
    return down(scalarMean(scalar));
  }
  return builder.value("add-scaled-vector", { a: [0, 0, 0], b: down(1), scale: modifier });
}

/**
 * `velocity` held to the speed limit: the speed over it shrinks by `dampen` every 1/30 s, then
 * drag slows the particle.
 */
function limitedVelocity(
  builder: GraphBuilder,
  velocity: SocketRef,
  limit: LimitVelocityModule,
  context: SystemGraphContext,
): SocketRef {
  const speed = builder.value("length", { v: velocity });
  const excess = builder.value(
    "binary-op",
    {
      a: builder.value(
        "binary-op",
        { a: speed, b: lifeValue(builder, limit.speed) },
        { op: "subtract" },
      ),
      b: 0,
    },
    { op: "max" },
  );
  const kept = builder.value(
    "binary-op",
    {
      a: 1 - Math.min(1, Math.max(0, limit.dampen)),
      b: multiplied(builder, builder.value("delta-time"), DAMPEN_FRAME_RATE),
    },
    { op: "power" },
  );
  const limitedSpeed = builder.value(
    "binary-op",
    { a: speed, b: multiplied(builder, excess, oneMinus(builder, kept)) },
    { op: "subtract" },
  );
  let limited = builder.value("add-scaled-vector", {
    a: [0, 0, 0],
    b: velocity,
    scale: builder.value(
      "binary-op",
      { a: limitedSpeed, b: builder.value("binary-op", { a: speed, b: 1e-6 }, { op: "max" }) },
      { op: "divide" },
    ),
  });
  if (!isZeroScalar(limit.drag)) {
    if (limit.drag.kind !== "constant") {
      context.note("Limit Velocity: a varying drag read as its mean");
    }
    limited = builder.value(
      "drag",
      { velocity: limited, damping: scalarMean(limit.drag) },
      {},
      "velocity",
    );
  }
  return limited;
}

interface Collided {
  readonly module: CollisionModule;
  readonly velocity: SocketRef;
  /** 1 on an update the particle hit a plane. */
  readonly contact: InputValue;
}

/** `velocity` bounced off the collision planes, `undefined` for a system with none. */
function collidedVelocity(
  builder: GraphBuilder,
  system: ParticleSystem,
  context: SystemGraphContext,
  start: SocketRef,
): Collided | undefined {
  const collision = system.collision;
  const planes = collision?.planes;
  if (collision === undefined || planes === undefined || planes.length === 0) {
    return undefined;
  }
  builder.section("Collision");
  const world = system.main.simulationSpace === "world";
  const radius = (scalarMean(sizeScalars(system.main.startSize)[0]) / 2) * collision.radiusScale;
  if (collision.bounce.kind !== "constant" || collision.dampen.kind !== "constant") {
    context.note("Collision: a varying bounce or dampen read over the particle's life");
  }
  const dampen = lifeValue(builder, collision.dampen);
  const restitution = multiplied(
    builder,
    lifeValue(builder, collision.bounce),
    oneMinus(builder, dampen),
  );
  let velocity = start;
  let contact: InputValue = 0;
  for (const plane of planes) {
    const node = builder.add("plane-collision", {
      velocity,
      point: world ? pointToWorld(builder, [...plane.point]) : [...plane.point],
      normal: world ? localToWorld(builder, [...plane.normal]) : [...plane.normal],
      radius,
      restitution,
      friction: dampen,
    });
    velocity = socket(node, "velocity");
    const hit = socket(node, "contact");
    contact =
      contact === 0 ? hit : builder.value("binary-op", { a: contact, b: hit }, { op: "max" });
  }
  return { module: collision, velocity, contact };
}

/** Kills a particle its collisions end, and raises the collision signal for the systems it fires. */
function bindCollisionEnd(
  builder: GraphBuilder,
  collided: Collided,
  context: SystemGraphContext,
): void {
  const { module: collision, contact, velocity } = collided;
  const kills: InputValue[] = [];
  const [leastLoss, mostLoss] = scalarBounds(collision.lifetimeLoss);
  if (leastLoss >= 1) {
    kills.push(contact);
  } else if (mostLoss > 0) {
    builder.attribute("lifetimeLost", "float");
    const lost = builder.value("add-scaled-vector", {
      a: builder.value("custom-attribute", {}, { type: "float", name: "lifetimeLost" }, "value"),
      b: contact,
      scale: lifeValue(builder, collision.lifetimeLoss),
    });
    builder.bind("attr:lifetimeLost", lost, "update");
    const lifetime = builder.value("builtin-attribute", {}, {}, "lifetime");
    kills.push(
      builder.value(
        "select",
        {
          a: builder.value("builtin-attribute", {}, {}, "age"),
          b: multiplied(builder, lifetime, oneMinus(builder, lost)),
          ifTrue: 1,
          ifFalse: 0,
        },
        { op: "greater-equal" },
      ),
    );
  }
  const speed = builder.value("length", { v: velocity });
  const killedAtSpeed = (bound: number, op: string): SocketRef =>
    builder.value("select", { a: speed, b: bound, ifTrue: contact, ifFalse: 0 }, { op });
  if (collision.minKillSpeed > 0) {
    kills.push(killedAtSpeed(collision.minKillSpeed, "less"));
  }
  if (Number.isFinite(collision.maxKillSpeed)) {
    kills.push(killedAtSpeed(collision.maxKillSpeed, "greater"));
  }
  const kill = kills.reduce(
    (all: InputValue | undefined, next) =>
      all === undefined ? next : builder.value("binary-op", { a: all, b: next }, { op: "max" }),
    undefined,
  );
  if (kill !== undefined) {
    builder.bind("kill", asSocket(builder, kill, "float"), "update");
  }
  if (context.signalsCollision) {
    builder.bind(signalSlot(COLLISION_SIGNAL), asSocket(builder, contact, "float"), "update");
  }
}

/** How the particle moves this update: its velocity, the velocity over its life added. */
function motionOf(builder: GraphBuilder, system: ParticleSystem, velocity: SocketRef): InputValue {
  const space: SimulationSpace = system.main.simulationSpace;
  let motion: InputValue = velocity;
  const overLifetime = system.velocityOverLifetime;
  if (
    overLifetime !== undefined &&
    (!isZeroVector(overLifetime) || !isOne(overLifetime.speedModifier))
  ) {
    builder.section("Velocity over Lifetime");
    if (!isZeroVector(overLifetime)) {
      motion = builder.value(
        "binary-op",
        { a: velocity, b: vectorIn(builder, overLifetime, space) },
        { op: "add" },
      );
    }
    if (!isOne(overLifetime.speedModifier)) {
      motion = builder.value("add-scaled-vector", {
        a: [0, 0, 0],
        b: motion,
        scale: lifeValue(builder, overLifetime.speedModifier),
      });
    }
  }
  const inherit = system.inheritVelocity;
  if (inherit?.mode === "current" && !isZeroScalar(inherit.multiplier)) {
    builder.section("Inherit Velocity");
    motion = builder.value("add-scaled-vector", {
      a: motion,
      b: builder.value("object-velocity"),
      scale: lifeValue(builder, inherit.multiplier),
    });
  }
  return motion;
}
