import type { FXRampPiece } from "../../core/ir/FXExpr";

/** The narrowest span a ramp passes at its own slope: a narrower one is a jump. */
export const NARROWEST_RAMP_SPAN = 1e-6;

/** The piece of a ramp adding the polynomial of `coefficients` between two positions. */
export function rampPiece(
  start: number,
  end: number,
  coefficients: FXRampPiece["coefficients"],
): FXRampPiece {
  const span = Math.max(end - start, NARROWEST_RAMP_SPAN);
  return { position: start, inverseSpan: 1 / span, coefficients };
}
