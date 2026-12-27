import { describe, expect, it } from "vitest";

import { operationCount } from "../../src/engine/core/codegen/operations.Internal";
import { withRampsInCode } from "../../src/engine/core/codegen/rampLocals.Internal";
import type { FXExpr } from "../../src/engine/core/ir/FXExpr";
import { ramp, ref } from "../../src/engine/core/ir/FXExprBuilder";
import { FX_FUNCTIONS } from "../../src/engine/core/ir/FXFunctions.Internal";
import { FX_VALUE_TYPES } from "../../src/engine/core/socket/FXValueType";

const FLOAT = FX_VALUE_TYPES.float;
const t = ref("targetInput", "t", FLOAT);

const line = (position: number, change: number) => ({
  position,
  inverseSpan: 4,
  coefficients: [[change]],
});

/** The value a scalar ramp ends at, added up in float32 as the GPU adds it. */
function endOf(expr: FXExpr): number {
  if (expr.kind !== "ramp") {
    throw new Error("not a ramp");
  }
  return expr.pieces.reduce((sum, { coefficients }) => {
    const change = coefficients.reduceRight((power, [value]) => Math.fround(power + value), 0);
    return Math.fround(sum + change);
  }, Math.fround(expr.start[0]));
}

describe("ramp", () => {
  it("comes back to exactly zero, whatever numbers it passed", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const at = (index: number): number => Math.sin(seed * 12.9898 + index * 78.233);
      const cubic = { position: 0.25, inverseSpan: 4, coefficients: [[at(1)], [at(2)], [at(3)]] };
      const reached = at(0) + at(1) + at(2) + at(3);
      const expr = ramp(t, [at(0)], [cubic, line(0.5, 0.1 - reached), line(0.75, -0.1)]);
      expect(endOf(expr)).toBe(0);
    }
  });

  it("costs a line 6 operations and a cubic 10 past another piece", () => {
    const cost = (coefficients: number[][]): number =>
      operationCount(
        ramp(t, [1], [{ position: 0.25, inverseSpan: 4, coefficients }]),
        FX_FUNCTIONS,
      );
    expect(cost([[2]])).toBe(6);
    expect(cost([[2], [3], [-4]])).toBe(10);
    expect(cost([[0]])).toBe(0);
  });

  it("gives a cubic's fraction a local and keeps a line's in place", () => {
    const names = ["u"];
    const pieces = [
      line(0, 0.5),
      { position: 0.25, inverseSpan: 4, coefficients: [[1], [2], [-3]] },
    ];
    const locals = withRampsInCode(
      [{ name: "a", type: FLOAT, expr: ramp(t, [1], pieces) }],
      () => names.shift() ?? "",
    );
    expect(locals.map((local) => local.name)).toEqual(["u", "a"]);
    expect(names).toEqual([]);
  });
});
