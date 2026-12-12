/**
 * The values an imported module feeds into a graph, as nodes or as numbers held inline: a value
 * over a particle's life, read at birth or along a curve, a color or a size, in either graph kind.
 */

import type { GraphBuilder, InputValue, SocketRef } from "./graphBuilder";
import type {
  BySpeed,
  ColorValue,
  Gradient,
  Scalar,
  SimulationSpace,
  SizeValue,
  Vector3Module,
} from "./particleModel";
import { curveData, gradientStops, isZeroScalar, linearColor, scalarBounds } from "./values";

/** Collects what a graph approximates or leaves out. */
export type Note = (text: string) => void;

/** Three values, one per axis. */
export type Axes = readonly [InputValue, InputValue, InputValue];

/**
 * `scalar` read where `at` says along its curves: a number for a constant, a stable random per
 * particle for a range, a curve, and a random mix of two curves for a range of curves. `key`
 * names its randoms, so another graph of the emitter reads the same ones.
 */
export function valueAt(
  builder: GraphBuilder,
  scalar: Scalar,
  at: () => InputValue,
  key?: string,
): InputValue {
  switch (scalar.kind) {
    case "constant":
      return scalar.value;
    case "range":
      return builder.random(scalar.min, scalar.max, key);
    case "curve":
      return builder.value("ramp", { t: at() }, { curve: curveData(scalar.curve, scalar.scale) });
    case "curveRange": {
      const t = at();
      return builder.value("mix", {
        a: builder.value("ramp", { t }, { curve: curveData(scalar.min, scalar.scale) }),
        b: builder.value("ramp", { t }, { curve: curveData(scalar.max, scalar.scale) }),
        t: builder.random(0, 1, key),
      });
    }
  }
}

/** `scalar` over a particle's life (see {@link valueAt}). */
export function lifeValue(builder: GraphBuilder, scalar: Scalar, key?: string): InputValue {
  return valueAt(builder, scalar, () => builder.value("life-ratio"), key);
}

/** The range of a value read at birth. A curve over the system's duration is noted and read whole. */
export function birthBounds(scalar: Scalar, label: string, note: Note): readonly [number, number] {
  if (scalar.kind === "curve" || scalar.kind === "curveRange") {
    note(`${label}: a curve over the duration read as the range it covers`);
  }
  return scalarBounds(scalar);
}

/** A value read at birth for a particle: a number, or a stable random named `key`. */
export function birthValue(
  builder: GraphBuilder,
  scalar: Scalar,
  label: string,
  note: Note,
  key?: string,
): InputValue {
  const [low, high] = birthBounds(scalar, label, note);
  return low === high ? low : builder.random(low, high, key);
}

/** The scalar of each axis of `size`. A uniform size is one scalar on all three. */
export function sizeScalars(size: SizeValue): readonly [Scalar, Scalar, Scalar] {
  return size.kind === "uniform" ? [size.size, size.size, size.size] : [size.x, size.y, size.z];
}

/**
 * Each axis of `size` read by `read`. A uniform size is read once and shared by the axes, so a
 * random one stays uniform.
 */
export function sizeAxes(
  size: SizeValue,
  read: (scalar: Scalar, axis: string) => InputValue,
): Axes {
  if (size.kind === "uniform") {
    const value = read(size.size, "");
    return [value, value, value];
  }
  return [read(size.x, "x"), read(size.y, "y"), read(size.z, "z")];
}

/** A particle's color at birth, linear, its randoms named `key`. */
export function colorAtBirth(
  builder: GraphBuilder,
  value: ColorValue,
  note: Note,
  key: string,
): InputValue {
  switch (value.kind) {
    case "color":
      return [...linearColor(value.color)];
    case "colorRange":
      return builder.value("mix", {
        a: [...linearColor(value.min)],
        b: [...linearColor(value.max)],
        t: builder.random(0, 1, key),
      });
    case "gradient":
      note("Start Color: a gradient over the system's duration read as a random point on it");
      return gradientAt(builder, value, () => builder.random(0, 1, key), key);
    case "randomColor":
    case "gradientRange":
      return gradientAt(builder, value, () => builder.random(0, 1, key), key);
  }
}

/** A color multiplier read where `at` says along its gradients, linear (see {@link valueAt}). */
export function colorAt(
  builder: GraphBuilder,
  value: ColorValue,
  at: () => InputValue,
  note: Note,
  key: string,
): InputValue {
  switch (value.kind) {
    case "gradient":
    case "randomColor":
    case "gradientRange":
      return gradientAt(builder, value, at, key);
    case "color":
    case "colorRange":
      return colorAtBirth(builder, value, note, key);
  }
}

/**
 * The gradient of `value` read where `at` says, linear. A range of two gradients reads both there
 * and mixes them at random.
 */
function gradientAt(
  builder: GraphBuilder,
  value: Extract<ColorValue, { readonly kind: "gradient" | "randomColor" | "gradientRange" }>,
  at: () => InputValue,
  key: string,
): SocketRef {
  const ramp = (gradient: Gradient): SocketRef =>
    builder.value(
      "color-ramp",
      { t: at() },
      { gradient: { stops: gradientStops(gradient) } },
      "color",
    );
  if (value.kind !== "gradientRange") {
    return ramp(value.gradient);
  }
  return builder.value("mix", {
    a: ramp(value.min),
    b: ramp(value.max),
    t: builder.random(0, 1, `${key}.mix`),
  });
}

/** Where `speed` lies in `module`'s range, from `0` at its start to `1` at its end. */
export function speedRatio(
  builder: GraphBuilder,
  speed: InputValue,
  module: BySpeed<unknown>,
): SocketRef {
  const [low, high] = module.range;
  return builder.value("clamp", {
    x: builder.value("remap", { x: speed, inMin: low, inMax: Math.max(high, low + 1e-6) }),
  });
}

/** A particle's velocity, the attribute its behavior moves it by. */
export function velocityAttribute(builder: GraphBuilder): SocketRef {
  return builder.value("custom-attribute", {}, { type: "vec3", name: "velocity" }, "value");
}

/** A particle's speed in a render graph, from its velocity. */
export function renderSpeed(builder: GraphBuilder): SocketRef {
  return builder.value("length", { v: velocityAttribute(builder) });
}

/** A direction in the system's own space, turned into the world's. */
export function localToWorld(builder: GraphBuilder, direction: InputValue): SocketRef {
  return builder.value("transform-direction", {
    m: builder.value("matrix-to-mat3", { m: builder.value("world-matrix") }),
    v: direction,
  });
}

/** A point in the system's own space, moved into the world's. */
export function pointToWorld(builder: GraphBuilder, point: InputValue): SocketRef {
  return builder.value("transform-point", { m: builder.value("world-matrix"), p: point });
}

/** `module`'s vector over the particle's life, in the simulation space. */
export function vectorIn(
  builder: GraphBuilder,
  module: Vector3Module,
  simulation: SimulationSpace,
): InputValue {
  const components = [module.x, module.y, module.z].map((scalar) => lifeValue(builder, scalar));
  const vector: InputValue = components.every((value) => typeof value === "number")
    ? components
    : builder.value(
        "combine",
        { x: components[0] ?? 0, y: components[1] ?? 0, z: components[2] ?? 0 },
        { type: "vec3" },
      );
  if (module.space === simulation) {
    return vector;
  }
  return module.space === "local"
    ? localToWorld(builder, vector)
    : builder.value("from-world", { value: vector }, { kind: "direction" });
}

/** `value` as an output: a constant node of `type` for a value held inline. */
export function asSocket(builder: GraphBuilder, value: InputValue, type = "vec3"): SocketRef {
  if (typeof value === "object" && !Array.isArray(value)) {
    return value as SocketRef;
  }
  return builder.value("constant", { value }, { type });
}

/** `1 - value`. */
export function oneMinus(builder: GraphBuilder, value: InputValue): InputValue {
  return typeof value === "number"
    ? 1 - value
    : builder.value("unary-op", { x: value }, { op: "one-minus" });
}

export function multiplied(builder: GraphBuilder, a: InputValue, b: InputValue): InputValue {
  if (typeof a === "number" && typeof b === "number") {
    return a * b;
  }
  if (a === 1) {
    return b;
  }
  if (b === 1) {
    return a;
  }
  return builder.value("binary-op", { a, b }, { op: "multiply" });
}

export function added(builder: GraphBuilder, a: InputValue, b: InputValue): InputValue {
  if (typeof a === "number" && typeof b === "number") {
    return a + b;
  }
  if (a === 0) {
    return b;
  }
  if (b === 0) {
    return a;
  }
  return builder.value("binary-op", { a, b }, { op: "add" });
}

export function multipliedColor(builder: GraphBuilder, a: InputValue, b: InputValue): SocketRef {
  return builder.value("binary-op", { a, b }, { op: "multiply" });
}

export function isOne(scalar: Scalar): boolean {
  const [low, high] = scalarBounds(scalar);
  return low === 1 && high === 1;
}

export function isOneSize(size: SizeValue): boolean {
  return sizeScalars(size).every(isOne);
}

export function isZeroVector(module: Vector3Module): boolean {
  return [module.x, module.y, module.z].every(isZeroScalar);
}
