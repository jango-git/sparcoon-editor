import { FX_VALUE_TYPES } from "../socket/FXValueType";
import type { FXExpr, FXRampExpr, FXRampPiece } from "./FXExpr";
import { add, lit, mul, sub } from "./FXExprBuilder";

/** A ramp as the arithmetic it stands for, where its numbers stay in the code. */
export function rampArithmetic(ramp: FXRampExpr): FXExpr {
  return rampValue(ramp, (piece) => rampFraction(ramp.t, piece));
}

/** The fraction of `piece`'s span `t` has passed. */
export function rampFraction(t: FXExpr, { position, inverseSpan }: FXRampPiece): FXExpr {
  const offset = position === 0 ? t : sub(t, lit(position));
  return {
    kind: "call",
    type: FX_VALUE_TYPES.float,
    fn: "clamp",
    args: [inverseSpan === 1 ? offset : mul(offset, lit(inverseSpan)), lit(0), lit(1)],
  };
}

/**
 * A ramp's value with each piece's fraction read as `fractionOf` gives it: the start plus every
 * piece's polynomial in Horner form, `((c3 * u + c2) * u + c1) * u`. Terms that change
 * nothing are left out, and a piece of nothing else reads no fraction.
 */
export function rampValue(
  { type, start, pieces }: FXRampExpr,
  fractionOf: (piece: FXRampPiece) => FXExpr,
): FXExpr {
  const literal = (values: readonly number[]): FXExpr => ({ kind: "lit", type, values });
  const plus = (sum: FXExpr | undefined, values: readonly number[]): FXExpr | undefined => {
    if (values.every((value) => value === 0)) {
      return sum;
    }
    return sum === undefined ? literal(values) : add(sum, literal(values));
  };
  const total = pieces.reduce<FXExpr | undefined>(
    (sum, piece) => {
      const polynomial = piece.coefficients.reduceRight<FXExpr | undefined>(
        (higher, coefficient) => {
          const factor = plus(higher, coefficient);
          if (factor === undefined) {
            return undefined;
          }
          const fraction = fractionOf(piece);
          return isOne(factor) ? fraction : mul(factor, fraction);
        },
        undefined,
      );
      if (polynomial === undefined) {
        return sum;
      }
      return sum === undefined ? polynomial : add(sum, polynomial);
    },
    plus(undefined, start),
  );
  return total ?? literal(start);
}

function isOne(expr: FXExpr): boolean {
  return expr.kind === "lit" && expr.values.length === 1 && expr.values[0] === 1;
}
