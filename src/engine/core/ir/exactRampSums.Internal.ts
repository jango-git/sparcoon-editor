import type { FXRampExpr, FXRampPiece } from "./FXExpr";

/** The bits below the largest number a ramp's numbers keep: one fewer than a float32 holds, which
 *  leaves room for the rounding itself. */
const KEPT_BITS = 23;

/**
 * The numbers of a ramp rounded to a binary step they share, so that `start` and the pieces passed
 * add up without error in float32 and in doubles alike: a ramp that comes back to zero is exactly
 * zero there. A piece's highest coefficient takes what the rounding of its others leaves.
 */
export function exactRampSums(
  start: readonly number[],
  pieces: readonly FXRampPiece[],
): Pick<FXRampExpr, "start" | "pieces"> {
  const channels = start.map((value, channel) =>
    exactChannelSums(
      value,
      pieces.map((piece) => piece.coefficients.map((power) => power[channel] ?? 0)),
    ),
  );
  return {
    start: channels.map((channel) => channel.start),
    pieces: pieces.map((piece, index) => ({
      ...piece,
      coefficients: piece.coefficients.map((_, power) =>
        channels.map((channel) => channel.pieces[index]?.[power] ?? 0),
      ),
    })),
  };
}

function exactChannelSums(
  start: number,
  pieces: readonly (readonly number[])[],
): { readonly start: number; readonly pieces: readonly (readonly number[])[] } {
  const ends: number[] = [];
  let end = start;
  let largest = Math.abs(start);
  for (const coefficients of pieces) {
    largest = Math.max(largest, Math.abs(end) + sumOf(coefficients.map(Math.abs)));
    end += sumOf(coefficients);
    ends.push(end);
  }
  if (largest === 0) {
    return { start, pieces };
  }
  const step = 2 ** (Math.ceil(Math.log2(largest)) - KEPT_BITS);
  const round = (value: number): number => Math.round(value / step) * step + 0;
  return {
    start: round(start),
    pieces: pieces.map((coefficients, index) => {
      const lower = coefficients.slice(0, -1).map(round);
      const added = round(ends[index] ?? 0) - round(ends[index - 1] ?? start);
      return [...lower, added - sumOf(lower)];
    }),
  };
}

function sumOf(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0);
}
