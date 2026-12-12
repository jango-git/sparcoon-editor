/**
 * The values of an imported effect as the editor holds them: curves sampled into the editor's
 * curves, gradients into its gradient stops, sRGB colors into linear ones, and the range a value
 * takes when the editor can only hold a range.
 */

import type { FXCurveData, FXGradientStop } from "../engine/core/nodes/FXParamSpec";
import { srgbToLinearRgba } from "../util/color";
import type { Color, ColorValue, Curve, Gradient, Scalar } from "./particleModel";

/** Samples a curve is checked at, between its keys, when it is turned into the editor's curve. */
const CURVE_SAMPLES = 64;
/** The largest error a sampled curve may keep, as a fraction of the curve's value span. */
const CURVE_TOLERANCE = 0.01;

/** `curve` at `time`, Hermite between keys and held flat before the first key and after the last. */
export function curveValueAt(curve: Curve, time: number): number {
  const first = curve[0];
  const last = curve[curve.length - 1];
  if (first === undefined || last === undefined) {
    return 0;
  }
  if (time <= first.time) {
    return first.value;
  }
  if (time >= last.time) {
    return last.value;
  }
  const end = curve.findIndex((key) => key.time > time);
  const start = curve[end - 1];
  const next = curve[end];
  if (start === undefined || next === undefined) {
    return last.value;
  }
  const span = next.time - start.time;
  if (span <= 0 || !Number.isFinite(start.outSlope) || !Number.isFinite(next.inSlope)) {
    return start.value;
  }
  const t = (time - start.time) / span;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * start.value +
    (t3 - 2 * t2 + t) * span * start.outSlope +
    (-2 * t3 + 3 * t2) * next.value +
    (t3 - t2) * span * next.inSlope
  );
}

/**
 * `curve` times `scale` as the editor's curve over `[0, 1]`: sharp points at its keys and where
 * a straight line between points strays from it by more than {@link CURVE_TOLERANCE} of its span.
 */
export function curveData(curve: Curve, scale: number): FXCurveData {
  const valueAt = (time: number): number => curveValueAt(curve, time) * scale;
  const times = new Set([0, 1, ...curve.map((key) => Math.min(1, Math.max(0, key.time)))]);
  const samples = Array.from({ length: CURVE_SAMPLES + 1 }, (_, index) => index / CURVE_SAMPLES);
  const values = samples.map(valueAt);
  const tolerance = Math.max(Math.max(...values) - Math.min(...values), 1e-6) * CURVE_TOLERANCE;
  const kept = [...times].sort((a, b) => a - b);
  for (let refined = true; refined;) {
    refined = false;
    for (let index = 0; index < kept.length - 1; index += 1) {
      const from = kept[index] ?? 0;
      const to = kept[index + 1] ?? 1;
      const worst = worstSample(samples, from, to, valueAt);
      if (worst !== undefined && worst.error > tolerance) {
        kept.splice(index + 1, 0, worst.time);
        refined = true;
        break;
      }
    }
  }
  return {
    points: kept.map((time) => ({ position: time, value: valueAt(time), interpolation: "sharp" })),
  };
}

/** The sample strictly between `from` and `to` farthest from the straight line between them. */
function worstSample(
  samples: readonly number[],
  from: number,
  to: number,
  valueAt: (time: number) => number,
): { readonly time: number; readonly error: number } | undefined {
  const fromValue = valueAt(from);
  const toValue = valueAt(to);
  let worst: { time: number; error: number } | undefined;
  for (const time of samples) {
    if (time <= from || time >= to) {
      continue;
    }
    const line = fromValue + ((toValue - fromValue) * (time - from)) / (to - from);
    const error = Math.abs(valueAt(time) - line);
    if (worst === undefined || error > worst.error) {
      worst = { time, error };
    }
  }
  return worst;
}

/** The least and the greatest value `scalar` takes. */
export function scalarBounds(scalar: Scalar): readonly [number, number] {
  switch (scalar.kind) {
    case "constant":
      return [scalar.value, scalar.value];
    case "range":
      return [Math.min(scalar.min, scalar.max), Math.max(scalar.min, scalar.max)];
    case "curve":
      return scaledBounds([curveBounds(scalar.curve)], scalar.scale);
    case "curveRange":
      return scaledBounds([curveBounds(scalar.min), curveBounds(scalar.max)], scalar.scale);
  }
}

/** The mean value of `scalar`, a curve's over `[0, 1]`. */
export function scalarMean(scalar: Scalar): number {
  switch (scalar.kind) {
    case "constant":
      return scalar.value;
    case "range":
      return (scalar.min + scalar.max) / 2;
    case "curve":
      return curveMean(scalar.curve) * scalar.scale;
    case "curveRange":
      return ((curveMean(scalar.min) + curveMean(scalar.max)) / 2) * scalar.scale;
  }
}

/** A random value between `min` and `max`, a constant when they are equal. */
export function rangeScalar(min: number, max: number): Scalar {
  return min === max ? { kind: "constant", value: max } : { kind: "range", min, max };
}

/** `scalar` times `factor`. */
export function scaledScalar(scalar: Scalar, factor: number): Scalar {
  switch (scalar.kind) {
    case "constant":
      return { kind: "constant", value: scalar.value * factor };
    case "range":
      return factor < 0
        ? { kind: "range", min: scalar.max * factor, max: scalar.min * factor }
        : { kind: "range", min: scalar.min * factor, max: scalar.max * factor };
    case "curve":
    case "curveRange":
      return { ...scalar, scale: scalar.scale * factor };
  }
}

/** Whether `scalar` is `0` throughout. */
export function isZeroScalar(scalar: Scalar): boolean {
  const [low, high] = scalarBounds(scalar);
  return low === 0 && high === 0;
}

function curveBounds(curve: Curve): readonly [number, number] {
  const values = sampledValues(curve);
  return [Math.min(...values), Math.max(...values)];
}

function curveMean(curve: Curve): number {
  const values = sampledValues(curve);
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sampledValues(curve: Curve): number[] {
  return Array.from({ length: CURVE_SAMPLES + 1 }, (_, index) =>
    curveValueAt(curve, index / CURVE_SAMPLES),
  );
}

function scaledBounds(
  bounds: readonly (readonly [number, number])[],
  scale: number,
): readonly [number, number] {
  const values = bounds.flatMap(([low, high]) => [low * scale, high * scale]);
  return [Math.min(...values), Math.max(...values)];
}

/** `color`, sRGB, as a linear color. */
export function linearColor(color: Color): readonly [number, number, number, number] {
  return srgbToLinearRgba(color);
}

/** How far past a key a fixed gradient's next color starts, as a fraction of the life. */
const STEP_WIDTH = 1e-3;

/**
 * `gradient` as the editor's linear gradient stops: one at every color or alpha key, each
 * carrying both the color and the alpha there. A fixed gradient gets a second stop just past
 * each key, where the next key's color starts.
 */
export function gradientStops(gradient: Gradient): FXGradientStop[] {
  const keyTimes = [
    ...gradient.colorKeys.map((key) => key.time),
    ...gradient.alphaKeys.map((key) => key.time),
  ];
  const stepTimes = gradient.fixed
    ? keyTimes.filter((time) => time + STEP_WIDTH < 1).map((time) => time + STEP_WIDTH)
    : [];
  const times = [...new Set([...keyTimes, ...stepTimes])].sort((a, b) => a - b);
  return (times.length > 0 ? times : [0]).map((time) => {
    const [red, green, blue] = gradientColorAt(gradient, time);
    return {
      position: time,
      color: linearColor([red, green, blue, gradientAlphaAt(gradient, time)]),
    };
  });
}

/** The sRGB color of `gradient` at `time`, its alpha left out. */
export function gradientColorAt(gradient: Gradient, time: number): Color {
  const value = keyedAt<Color>(
    gradient.colorKeys.map((key) => ({ time: key.time, value: key.color })),
    time,
    gradient.fixed,
    (from, to, fraction) => mixColors(from, to, fraction),
  );
  return value ?? [1, 1, 1, 1];
}

/** The alpha of `gradient` at `time`. */
export function gradientAlphaAt(gradient: Gradient, time: number): number {
  return (
    keyedAt(
      gradient.alphaKeys.map((key) => ({ time: key.time, value: key.alpha })),
      time,
      gradient.fixed,
      (from, to, fraction) => from + (to - from) * fraction,
    ) ?? 1
  );
}

/** The sRGB color a {@link ColorValue} averages to, a gradient's over `[0, 1]`. */
export function meanColor(value: ColorValue): Color {
  switch (value.kind) {
    case "color":
      return value.color;
    case "colorRange":
      return mixColors(value.min, value.max, 0.5);
    case "gradient":
    case "randomColor":
      return gradientMean(value.gradient);
    case "gradientRange":
      return mixColors(gradientMean(value.min), gradientMean(value.max), 0.5);
  }
}

function gradientMean(gradient: Gradient): Color {
  const samples = Array.from({ length: 17 }, (_, index) => index / 16);
  const sum = samples.reduce<[number, number, number, number]>(
    (total, time) => {
      const color = gradientColorAt(gradient, time);
      return [
        total[0] + color[0],
        total[1] + color[1],
        total[2] + color[2],
        total[3] + gradientAlphaAt(gradient, time),
      ];
    },
    [0, 0, 0, 0],
  );
  return [
    sum[0] / samples.length,
    sum[1] / samples.length,
    sum[2] / samples.length,
    sum[3] / samples.length,
  ];
}

export function mixColors(from: Color, to: Color, fraction: number): Color {
  return [
    from[0] + (to[0] - from[0]) * fraction,
    from[1] + (to[1] - from[1]) * fraction,
    from[2] + (to[2] - from[2]) * fraction,
    from[3] + (to[3] - from[3]) * fraction,
  ];
}

/**
 * The value of `keys` at `time`: linear between keys, or when `fixed` the value of the first key at
 * or after `time`, which holds back to the key before it.
 */
function keyedAt<T>(
  keys: readonly { readonly time: number; readonly value: T }[],
  time: number,
  fixed: boolean,
  mix: (from: T, to: T, fraction: number) => T,
): T | undefined {
  const sorted = [...keys].sort((a, b) => a.time - b.time);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (first === undefined || last === undefined) {
    return undefined;
  }
  if (time <= first.time) {
    return first.value;
  }
  if (time >= last.time) {
    return last.value;
  }
  const end = sorted.findIndex((key) => key.time > time);
  const start = sorted[end - 1];
  const next = sorted[end];
  if (start === undefined || next === undefined) {
    return last.value;
  }
  if (fixed) {
    return (sorted.find((key) => key.time >= time) ?? last).value;
  }
  return mix(start.value, next.value, (time - start.time) / (next.time - start.time));
}
