import type { FXExpr } from "../../core/ir/FXExpr";
import type { FXExprBuilderApi } from "../../core/ir/FXExprBuilder";

/** A point of a ramp: the value it has at `position`. */
export interface FXRampKnot {
  readonly position: number;
  readonly value: readonly number[];
}

/** How a ramp passes between two knots no farther apart than `minimumSpan`. */
export interface FXNarrowSpan {
  readonly minimumSpan: number;
  /** The slope it takes there: zero keeps the value before, a steep one makes a hard edge. */
  readonly inverseSpan: number;
}

/** The piecewise-linear ramp of `t` through `knots`, in order of position, `empty` without any. */
export function knotRamp(
  t: FXExpr,
  knots: readonly FXRampKnot[],
  empty: readonly number[],
  narrow: FXNarrowSpan,
  fn: FXExprBuilderApi,
): FXExpr {
  return fn.ramp(
    t,
    knots[0]?.value ?? empty,
    knots.slice(1).map(({ position: end, value }, index) => {
      const position = knots[index]?.position ?? 0;
      const span = end - position;
      const inverseSpan = span > narrow.minimumSpan ? 1 / span : narrow.inverseSpan;
      return { position, inverseSpan, value };
    }),
  );
}
