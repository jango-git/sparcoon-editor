/**
 * How an editable scalar curve reads. Its smooth or sharp anchors are sampled the same way by the
 * Curve node's compile, the curve editor's preview and a play's rate curve, which bakes to linear
 * knots.
 */

import type { FXCurveData } from "./FXParamSpec";

/**
 * Cap on adaptive subdivision: placement stops splitting once the curve has this many knots. The
 * curve's own anchors are never dropped, so a curve authored with more anchors bakes to one knot
 * per anchor.
 */
const CURVE_MAX_POINTS = 32;

/**
 * How far a curve may be drawn from what its author set, as a fraction of its output range, so it
 * does not depend on the output's units. `1/256` matches the precision of an 8-bit LUT.
 */
const CURVE_ERROR_FRACTION = 1 / 256;

/** A curve anchor as sampled, with its position, output value and smoothing. */
export interface FXCurveAnchor {
  readonly position: number;
  readonly value: number;
  readonly smooth: boolean;
}

/**
 * Catmull-Rom slope (dy/dx) at anchor `index`, from the finite difference of its neighbours
 * (one-sided at the ends). A sharp anchor never uses it (its segments are forced linear).
 */
function anchorSlope(anchors: readonly FXCurveAnchor[], index: number): number {
  const current = anchors[index];
  if (current === undefined) {
    throw new Error("anchorSlope: index out of range for anchors array");
  }
  const previousAnchor = anchors[index - 1] ?? current;
  const nextAnchor = anchors[index + 1] ?? current;
  const positionDelta = nextAnchor.position - previousAnchor.position;
  return positionDelta > 1e-6 ? (nextAnchor.value - previousAnchor.value) / positionDelta : 0;
}

/**
 * Samples the smoothed curve at `position`, from 0 to 1. A segment is a cubic Hermite with
 * Catmull-Rom tangents, each scaled by the segment's span into output units, when both endpoints
 * are smooth. When either is sharp the segment stays linear, which makes a clean corner.
 */
export function sampleCurveAnchors(anchors: readonly FXCurveAnchor[], position: number): number {
  const first = anchors[0];
  const last = anchors[anchors.length - 1];
  if (first === undefined || last === undefined) {
    throw new Error("sampleCurveAnchors: anchors array must not be empty");
  }
  if (position <= first.position) {
    return first.value;
  }
  if (position >= last.position) {
    return last.value;
  }
  let index = 0;
  while (index < anchors.length - 1) {
    const nextAnchor = anchors[index + 1];
    if (nextAnchor === undefined || nextAnchor.position > position) {
      break;
    }
    index++;
  }
  const segmentStart = anchors[index];
  const segmentEnd = anchors[index + 1];
  if (segmentStart === undefined || segmentEnd === undefined) {
    throw new Error("sampleCurveAnchors: segment index out of range during curve sampling");
  }
  const span = segmentEnd.position - segmentStart.position;
  if (span <= 1e-6) {
    return segmentEnd.value;
  }
  const fraction = (position - segmentStart.position) / span;
  if (!segmentStart.smooth || !segmentEnd.smooth) {
    return segmentStart.value + (segmentEnd.value - segmentStart.value) * fraction;
  }
  const startTangent = anchorSlope(anchors, index) * span;
  const endTangent = anchorSlope(anchors, index + 1) * span;
  const squared = fraction * fraction;
  const cubed = squared * fraction;
  return (
    (2 * cubed - 3 * squared + 1) * segmentStart.value +
    (cubed - 2 * squared + fraction) * startTangent +
    (-2 * cubed + 3 * squared) * segmentEnd.value +
    (cubed - squared) * endTangent
  );
}

/** A baked knot, with its position from 0 to 1 and the smoothed curve's value there. */
interface FXCurveKnot {
  readonly position: number;
  readonly value: number;
}

/**
 * Chooses where to sample the smoothed curve, adaptively. The ends of the range and every anchor,
 * clamped into it, are knots, so a sharp corner is reproduced exactly. Then the segment with the
 * worst linear-reconstruction error is split at its middle, until every segment is within
 * `epsilon`, cannot be split without a zero-span part, or the curve has `maxPoints` knots, anchors
 * included. A straight line stays a single segment.
 */
function adaptiveCurveKnots(
  anchors: readonly FXCurveAnchor[],
  epsilon: number,
  maxPoints: number,
): FXCurveKnot[] {
  const sampleAt = (position: number): number => sampleCurveAnchors(anchors, position);
  const positions = new Set<number>([0, 1]);
  for (const anchor of anchors) {
    positions.add(Math.min(1, Math.max(0, anchor.position)));
  }
  const knots: FXCurveKnot[] = [...positions]
    .sort((a, b) => a - b)
    .map((position) => ({ position, value: sampleAt(position) }));

  while (knots.length < maxPoints) {
    let worstError = epsilon;
    let worstIndex = -1;
    let worstMiddle = 0;
    let worstValue = 0;
    for (let index = 0; index < knots.length - 1; index++) {
      const segmentStart = knots[index];
      const segmentEnd = knots[index + 1];
      if (segmentStart === undefined || segmentEnd === undefined) {
        continue;
      }
      const middle = 0.5 * (segmentStart.position + segmentEnd.position);
      if (middle <= segmentStart.position || middle >= segmentEnd.position) {
        continue;
      }
      const trueValue = sampleAt(middle);
      const error = Math.abs(trueValue - 0.5 * (segmentStart.value + segmentEnd.value));
      if (error > worstError) {
        worstError = error;
        worstIndex = index;
        worstMiddle = middle;
        worstValue = trueValue;
      }
    }
    if (worstIndex < 0) {
      break;
    }
    knots.splice(worstIndex + 1, 0, { position: worstMiddle, value: worstValue });
  }
  return knots;
}

/** The anchors of `curve`, sorted by position. */
export function curveAnchors(curve: FXCurveData): FXCurveAnchor[] {
  return curve.points
    .map((point) => ({
      position: point.position,
      value: point.value,
      smooth: point.interpolation !== "sharp",
    }))
    .sort((a, b) => a.position - b.position);
}

/** The error allowed in drawing the curve of `anchors` (see {@link CURVE_ERROR_FRACTION}). */
export function curveTolerance(anchors: readonly FXCurveAnchor[]): number {
  const values = anchors.map((anchor) => anchor.value);
  const range = Math.max(...values) - Math.min(...values);
  return Math.max(range, 1e-6) * CURVE_ERROR_FRACTION;
}

/**
 * The knots an editable scalar curve bakes to, adaptively placed (see {@link adaptiveCurveKnots})
 * within an error that is a fraction of the curve's output range. A flat curve never subdivides.
 */
export function bakedCurveKnots(curve: FXCurveData): FXCurveKnot[] {
  const anchors = curveAnchors(curve);
  if (anchors.length === 0) {
    return [];
  }
  return adaptiveCurveKnots(anchors, curveTolerance(anchors), CURVE_MAX_POINTS);
}
