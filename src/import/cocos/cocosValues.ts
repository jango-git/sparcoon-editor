/**
 * Cocos Creator's particle values in the import's model: `CurveRange` as a scalar, `GradientRange`
 * as a color value, and colors, vectors and rotations. Colors are stored as bytes, and curves as
 * keys with their own interpolation.
 */

import { Euler, Quaternion as ThreeQuaternion } from "three";

import { isRecord } from "../../util/guards";
import type {
  Color,
  ColorValue,
  Curve,
  CurveKey,
  Gradient,
  Quaternion,
  Scalar,
  Vector3,
} from "../particleModel";
import { rangeScalar } from "../values";
import { type CocosObjects, numberOf } from "./cocosJson";

/** How a curve key runs to the next one, as `interpolationMode` numbers it. */
const LINEAR = 0;
const CONSTANT = 1;

/** A gradient's `mode` that holds each key's color up to it instead of blending. */
const GRADIENT_FIXED = 1;

/**
 * A `CurveRange`: a constant, a curve, two curves or two constants, the curves times their
 * `multiplier`. `missing` stands in for a field the file does not have.
 */
export function scalarOf(objects: CocosObjects, value: unknown, missing = 0): Scalar {
  const range = objects.object(value);
  if (range === undefined) {
    return { kind: "constant", value: missing };
  }
  const scale = numberOf(range["multiplier"]) ?? 1;
  switch (numberOf(range["mode"]) ?? 0) {
    case 1:
      return { kind: "curve", curve: curveOf(objects, range["spline"]), scale };
    case 2:
      return {
        kind: "curveRange",
        min: curveOf(objects, range["splineMin"]),
        max: curveOf(objects, range["splineMax"]),
        scale,
      };
    case 3:
      return rangeScalar(numberOf(range["constantMin"]) ?? 0, numberOf(range["constantMax"]) ?? 0);
    default:
      return { kind: "constant", value: numberOf(range["constant"]) ?? 0 };
  }
}

/**
 * The upper bound of `scalar`, which Cocos plays for the values it reads without a random number:
 * a range's maximum and the upper of two curves.
 */
export function upperOf(scalar: Scalar): Scalar {
  switch (scalar.kind) {
    case "range":
      return { kind: "constant", value: scalar.max };
    case "curveRange":
      return { kind: "curve", curve: scalar.max, scale: scalar.scale };
    case "constant":
    case "curve":
      return scalar;
  }
}

/**
 * A `RealCurve`: keys at `_times` with their values and tangents in `_values`. A linear key runs
 * straight to the next one and a constant key holds until it, so their slopes are set from that.
 */
function curveOf(objects: CocosObjects, value: unknown): Curve {
  const curve = objects.object(value);
  const timeList = curve?.["_times"];
  const times = Array.isArray(timeList)
    ? (timeList as readonly unknown[]).map((time) => numberOf(time) ?? 0)
    : [];
  const keys = objects.objectList(curve?.["_values"]);
  const valueAt = (index: number): number => numberOf(keys[index]?.["value"]) ?? 0;
  const modeAt = (index: number): number => numberOf(keys[index]?.["interpolationMode"]) ?? LINEAR;
  const lineFrom = (index: number): number => {
    const span = (times[index + 1] ?? 0) - (times[index] ?? 0);
    return span > 0 ? (valueAt(index + 1) - valueAt(index)) / span : 0;
  };
  return times.map((time, index): CurveKey => {
    const hasNext = index + 1 < times.length;
    const key = keys[index];
    let outSlope = numberOf(key?.["rightTangent"]) ?? 0;
    if (hasNext && modeAt(index) === LINEAR) {
      outSlope = lineFrom(index);
    } else if (hasNext && modeAt(index) === CONSTANT) {
      outSlope = Infinity;
    }
    return {
      time,
      value: valueAt(index),
      inSlope:
        index > 0 && modeAt(index - 1) === LINEAR
          ? lineFrom(index - 1)
          : (numberOf(key?.["leftTangent"]) ?? 0),
      outSlope,
    };
  });
}

/**
 * A `GradientRange`: a color, a gradient, two colors, two gradients, or a random key of a
 * gradient. A random key becomes a fixed gradient that spends an equal share of its time on each
 * key, the alpha picked along with the color instead of on its own.
 */
export function colorValueOf(objects: CocosObjects, value: unknown): ColorValue {
  const range = objects.object(value);
  if (range === undefined) {
    return { kind: "color", color: [1, 1, 1, 1] };
  }
  switch (numberOf(range["_mode"] ?? range["mode"]) ?? 0) {
    case 1:
      return { kind: "gradient", gradient: gradientOf(objects, range["gradient"]) };
    case 2:
      return {
        kind: "colorRange",
        min: colorOf(range["colorMin"]),
        max: colorOf(range["colorMax"]),
      };
    case 3:
      return {
        kind: "gradientRange",
        min: gradientOf(objects, range["gradientMin"]),
        max: gradientOf(objects, range["gradientMax"]),
      };
    case 4:
      return { kind: "randomColor", gradient: keyPicks(objects, range["gradient"]) };
    default:
      return { kind: "color", color: colorOf(range["color"]) };
  }
}

/** The upper bound of `value`, which Cocos plays for the colors of a trail: two colors' second. */
export function upperColorOf(value: ColorValue): ColorValue {
  switch (value.kind) {
    case "colorRange":
      return { kind: "color", color: value.max };
    case "gradientRange":
      return { kind: "gradient", gradient: value.max };
    case "color":
    case "gradient":
    case "randomColor":
      return value;
  }
}

/**
 * A `Gradient`. Cocos fades a gradient to black and to transparent before its first key and after
 * its last, so keys there are added where it has two or more keys and they do not reach the ends.
 */
function gradientOf(objects: CocosObjects, value: unknown): Gradient {
  const { colorKeys, alphaKeys, fixed } = gradientKeys(objects, value);
  return {
    colorKeys: withFadedEnds(colorKeys, (time) => ({ time, color: [0, 0, 0, 1] })),
    alphaKeys: withFadedEnds(alphaKeys, (time) => ({ time, alpha: 0 })),
    fixed,
  };
}

/** A gradient that holds each key of the gradient `value` for an equal share of its time. */
function keyPicks(objects: CocosObjects, value: unknown): Gradient {
  const { colorKeys, alphaKeys } = gradientKeys(objects, value);
  const spread = <T extends { readonly time: number }>(keys: readonly T[]): T[] =>
    keys.map((key, index) => ({ ...key, time: (index + 1) / keys.length }));
  return { colorKeys: spread(colorKeys), alphaKeys: spread(alphaKeys), fixed: true };
}

/** The keys of the gradient `value` in time order, as the file has them. */
function gradientKeys(objects: CocosObjects, value: unknown): Gradient {
  const gradient = objects.object(value);
  const byTime = (a: { time: number }, b: { time: number }): number => a.time - b.time;
  return {
    colorKeys: objects
      .objectList(gradient?.["colorKeys"])
      .map((key) => ({ time: numberOf(key["time"]) ?? 0, color: colorOf(key["color"]) }))
      .sort(byTime),
    alphaKeys: objects
      .objectList(gradient?.["alphaKeys"])
      .map((key) => ({
        time: numberOf(key["time"]) ?? 0,
        alpha: (numberOf(key["alpha"]) ?? 255) / 255,
      }))
      .sort(byTime),
    fixed: numberOf(gradient?.["mode"]) === GRADIENT_FIXED,
  };
}

function withFadedEnds<T extends { readonly time: number }>(
  keys: readonly T[],
  faded: (time: number) => T,
): T[] {
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (first === undefined || last === undefined || keys.length < 2) {
    return [...keys];
  }
  return [...(first.time > 0 ? [faded(0)] : []), ...keys, ...(last.time < 1 ? [faded(1)] : [])];
}

/** A `cc.Color`, its channels bytes, white where one is missing. */
export function colorOf(value: unknown): Color {
  const color = isRecord(value) ? value : {};
  const channel = (key: string): number => (numberOf(color[key]) ?? 255) / 255;
  return [channel("r"), channel("g"), channel("b"), channel("a")];
}

/** A `cc.Vec3`, `fallback`'s component where one is missing. */
export function vectorOf(value: unknown, fallback: Vector3): Vector3 {
  const vector = isRecord(value) ? value : {};
  return [
    numberOf(vector["x"]) ?? fallback[0],
    numberOf(vector["y"]) ?? fallback[1],
    numberOf(vector["z"]) ?? fallback[2],
  ];
}

/** A `cc.Quat`, the identity where it is missing. */
export function quaternionOf(value: unknown): Quaternion {
  const rotation = isRecord(value) ? value : {};
  return [
    numberOf(rotation["x"]) ?? 0,
    numberOf(rotation["y"]) ?? 0,
    numberOf(rotation["z"]) ?? 0,
    numberOf(rotation["w"]) ?? 1,
  ];
}

/** Cocos Euler angles in degrees, applied in the order three.js names `YZX`. */
export function rotationOfEuler([x, y, z]: Vector3): Quaternion {
  const toRadians = Math.PI / 180;
  const rotation = new ThreeQuaternion().setFromEuler(
    new Euler(x * toRadians, y * toRadians, z * toRadians, "YZX"),
  );
  return [rotation.x, rotation.y, rotation.z, rotation.w];
}
