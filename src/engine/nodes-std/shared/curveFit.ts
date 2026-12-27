import { operationCount } from "../../core/codegen/operations.Internal";
import type { FXRampExpr, FXRampPiece } from "../../core/ir/FXExpr";
import { ramp, ref } from "../../core/ir/FXExprBuilder";
import { FX_FUNCTIONS } from "../../core/ir/FXFunctions.Internal";
import type { FXCurveAnchor } from "../../core/nodes/FXCurveSampling";
import { curveAnchors, curveTolerance, sampleCurveAnchors } from "../../core/nodes/FXCurveSampling";
import type { FXCurveData } from "../../core/nodes/FXParamSpec";
import { FX_VALUE_TYPES } from "../../core/socket/FXValueType";
import { NARROWEST_RAMP_SPAN, rampPiece } from "./rampPiece";

/** The degrees of the polynomials a curve is made of: lines and cubics. */
const PIECE_DEGREES: readonly number[] = [1, 3];

/** How many points between two neighbouring breakpoints a piece is checked at. */
const SAMPLES_PER_SPAN = 32;

/** A point of the curve. */
interface FXCurvePoint {
  readonly position: number;
  readonly value: number;
}

/** The cheapest pieces found from the first breakpoint to another. */
interface FXCurvePath {
  readonly operations: number;
  readonly pieces: readonly FXRampPiece[];
}

/**
 * The ramp that draws `curve` over positions from 0 to 1 in the fewest operations. Any run of
 * neighbouring spans may become one polynomial of {@link PIECE_DEGREES}, or nothing where the curve
 * is flat, if it stays within the curve's tolerance and between its lowest and highest values. The
 * cheapest sequence is found by dynamic programming over the breakpoints.
 */
export function fitCurve(curve: FXCurveData): Pick<FXRampExpr, "start" | "pieces"> {
  const anchors = curveAnchors(curve);
  if (anchors.length === 0) {
    return { start: [0], pieces: [] };
  }
  const sampleAt = (position: number): number => sampleCurveAnchors(anchors, position);
  const breakpoints = curveBreakpoints(anchors);
  const spans = breakpoints
    .slice(1)
    .map((end, index) => samplesBetween(breakpoints[index] ?? end, end, sampleAt));
  const accepts = curveCheck([...breakpoints, ...spans.flat()], curveTolerance(anchors));

  const paths: FXCurvePath[] = [{ operations: 0, pieces: [] }];
  breakpoints.slice(1).forEach((end, endIndex) => {
    let best: FXCurvePath | undefined;
    paths.forEach((path, startIndex) => {
      const start = breakpoints[startIndex] ?? end;
      const inside = [
        ...breakpoints.slice(startIndex + 1, endIndex + 1),
        ...spans.slice(startIndex, endIndex + 1).flat(),
      ];
      const coefficients = cheapestPolynomial(start, end, sampleAt, (polynomial) =>
        accepts(start, end, polynomial, inside),
      );
      if (coefficients === undefined) {
        return;
      }
      const pieces = coefficients.length === 0 ? [] : [pieceOf(start, end, coefficients)];
      const operations = path.operations + pieceOperations(pieces);
      if (best === undefined || operations < best.operations) {
        best = { operations, pieces: [...path.pieces, ...pieces] };
      }
    });
    if (best === undefined) {
      throw new Error("fitCurve: no polynomial draws a span of the curve");
    }
    paths.push(best);
  });
  return {
    start: [breakpoints[0]?.value ?? sampleAt(0)],
    pieces: paths[paths.length - 1]?.pieces ?? [],
  };
}

/** The anchors of the curve from 0 to 1, and the point at either end of that range the curve
 *  passes between two anchors. */
function curveBreakpoints(anchors: readonly FXCurveAnchor[]): readonly FXCurvePoint[] {
  const positions = anchors.map((anchor) => anchor.position);
  const cuts = [0, 1].filter(
    (cut) =>
      Math.min(...positions) < cut && cut < Math.max(...positions) && !positions.includes(cut),
  );
  return [
    ...anchors.filter(({ position }) => position >= 0 && position <= 1),
    ...cuts.map((position) => ({ position, value: sampleCurveAnchors(anchors, position) })),
  ].sort((a, b) => a.position - b.position);
}

/** The curve between two neighbouring breakpoints, evenly spaced; a jump has nothing between. */
function samplesBetween(
  start: FXCurvePoint,
  end: FXCurvePoint,
  sampleAt: (position: number) => number,
): readonly FXCurvePoint[] {
  const span = end.position - start.position;
  if (span <= NARROWEST_RAMP_SPAN) {
    return [];
  }
  return Array.from({ length: SAMPLES_PER_SPAN }, (_, index) => {
    const position = start.position + (span * (index + 1)) / (SAMPLES_PER_SPAN + 1);
    return { position, value: sampleAt(position) };
  });
}

/** Whether the polynomial between two points may stand for the curve's points `inside`. */
type FXCurveCheck = (
  start: FXCurvePoint,
  end: FXCurvePoint,
  coefficients: readonly number[],
  inside: readonly FXCurvePoint[],
) => boolean;

/** The check of the curve through `points` (see {@link fitCurve}). */
function curveCheck(points: readonly FXCurvePoint[], tolerance: number): FXCurveCheck {
  const rounding = tolerance * 1e-6;
  const values = points.map((point) => point.value);
  const lowest = Math.min(...values) - rounding;
  const highest = Math.max(...values) + rounding;
  return (start, end, coefficients, inside) =>
    inside.every(({ position, value }) => {
      const fraction = (position - start.position) / (end.position - start.position);
      const drawn =
        start.value + coefficients.reduceRight((sum, power) => (sum + power) * fraction, 0);
      return Math.abs(drawn - value) <= tolerance && drawn >= lowest && drawn <= highest;
    });
}

/** The coefficients of the lowest polynomial from `start` to `end` that `accepts` takes, from the
 *  first power up: none where the curve is flat, `undefined` when none will do. */
function cheapestPolynomial(
  start: FXCurvePoint,
  end: FXCurvePoint,
  sampleAt: (position: number) => number,
  accepts: (coefficients: readonly number[]) => boolean,
): readonly number[] | undefined {
  if (start.value === end.value && accepts([])) {
    return [];
  }
  for (const degree of PIECE_DEGREES) {
    const coefficients = polynomialBetween(start, end, sampleAt, degree);
    if (accepts(coefficients)) {
      return coefficients;
    }
  }
  return undefined;
}

/**
 * The polynomial of `degree` through both ends and the Chebyshev points between them, as the
 * coefficients of what it adds to the start's value, from the first power up. Found by divided
 * differences, then expanded into powers of the fraction of the span.
 */
function polynomialBetween(
  start: FXCurvePoint,
  end: FXCurvePoint,
  sampleAt: (position: number) => number,
  degree: number,
): readonly number[] {
  const nodes = Array.from(
    { length: degree + 1 },
    (_, index) => (1 - Math.cos((Math.PI * index) / degree)) / 2,
  );
  const differences = nodes.map((node, index) => {
    if (index === 0) {
      return 0;
    }
    const value =
      index === degree
        ? end.value
        : sampleAt(start.position + (end.position - start.position) * node);
    return value - start.value;
  });
  for (let order = 1; order <= degree; order++) {
    for (let index = degree; index >= order; index--) {
      const span = (nodes[index] ?? 0) - (nodes[index - order] ?? 0);
      differences[index] = ((differences[index] ?? 0) - (differences[index - 1] ?? 0)) / span;
    }
  }
  const powers = differences.reduceRight<readonly number[]>((polynomial, difference, index) => {
    const node = nodes[index] ?? 0;
    const shifted = [0, ...polynomial];
    return shifted.map(
      (value, power) => value - node * (polynomial[power] ?? 0) + (power === 0 ? difference : 0),
    );
  }, []);
  return powers.slice(1, degree + 1);
}

function pieceOf(
  start: FXCurvePoint,
  end: FXCurvePoint,
  coefficients: readonly number[],
): FXRampPiece {
  return rampPiece(
    start.position,
    end.position,
    coefficients.map((value) => [value]),
  );
}

/** What `pieces` add to the cost of a ramp, by the count the editor shows. */
function pieceOperations(pieces: readonly FXRampPiece[]): number {
  const position = ref("local", "t", FX_VALUE_TYPES.float);
  return operationCount(ramp(position, [1], pieces), FX_FUNCTIONS);
}
