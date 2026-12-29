import type { FXExpr, FXRampPiece } from "../ir/FXExpr";
import { ref } from "../ir/FXExprBuilder";
import { rampFraction, rampValue } from "../ir/rampArithmetic.Internal";
import { rewrite } from "../ir/visit.Internal";
import type { FXTypedLocal } from "./drawStage.Internal";

/**
 * A GLSL stage's `locals` with each ramp as arithmetic, its numbers in the code: the counterpart of
 * `FXProgramConstants`. A piece's fraction its polynomial reads more than once becomes a local of
 * its own, named by `nextName`.
 */
export function withRampsInCode<L extends FXTypedLocal>(
  locals: readonly L[],
  nextName: () => string,
): L[] {
  return locals.flatMap((local) => {
    const fractions: L[] = [];
    const expr = rewrite(local.expr, (node) => {
      if (node.kind !== "ramp") {
        return undefined;
      }
      const named = new Map<FXRampPiece, FXExpr>();
      return rampValue(node, (piece) => {
        const fraction = rampFraction(node.t, piece);
        if (piece.coefficients.length === 1) {
          return fraction;
        }
        const known = named.get(piece);
        if (known !== undefined) {
          return known;
        }
        const name = nextName();
        const read = ref("local", name, fraction.type);
        named.set(piece, read);
        fractions.push({ ...local, name, type: fraction.type, expr: fraction });
        return read;
      });
    });
    return [...fractions, { ...local, expr }];
  });
}
