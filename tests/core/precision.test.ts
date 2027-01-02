import { describe, expect, it } from "vitest";

import type { FXTypedLocal } from "../../src/engine/core/codegen/drawStage.Internal";
import {
  type FXPrecisionRoot,
  markMediumPrecision,
} from "../../src/engine/core/codegen/precision.Internal";
import { FXProgramConstants } from "../../src/engine/core/codegen/programConstants.Internal";
import { withRampsInCode } from "../../src/engine/core/codegen/rampLocals.Internal";
import type { FXExpr } from "../../src/engine/core/ir/FXExpr";
import {
  add,
  authoredLit,
  column,
  construct,
  div,
  gt,
  lit,
  mul,
  passingPrecision,
  pureRaw,
  ramp,
  raw,
  ref,
  select,
  sub,
  swizzle,
} from "../../src/engine/core/ir/FXExprBuilder";
import type { FXValueType } from "../../src/engine/core/socket/FXValueType";
import { FX_VALUE_TYPES } from "../../src/engine/core/socket/FXValueType";
import { call } from "../helpers/exprCall";

const {
  float: FLOAT,
  vec2: VEC2,
  vec3: VEC3,
  vec4: VEC4,
  mat4: MAT4,
  int: INT,
  sampler2D: SAMPLER2D,
} = FX_VALUE_TYPES;

const local = (name: string, expr: FXExpr): FXTypedLocal => ({ name, expr, type: expr.type });
const read = (name: string, type: FXValueType = FLOAT): FXExpr => ref("local", name, type);
const input = (name: string, type: FXValueType = FLOAT): FXExpr => ref("targetInput", name, type);
const sample = (sampler: string, uv: FXExpr): FXExpr =>
  raw(VEC4, "glsl", "texture2D($1, $0)", 1, uv, ref("uniform", sampler, SAMPLER2D));

/** The names medium precision is enough for, `uv` being the one input it is enough for. */
function medium(
  locals: readonly FXTypedLocal[],
  roots: readonly FXPrecisionRoot[] = [{ name: "out", mediumPrecision: true }],
): string[] {
  return [...markMediumPrecision(locals, roots, (name) => name === "uv").medium].sort();
}

describe("markMediumPrecision", () => {
  it("passes what the output needs through arithmetic, and marks the locals", () => {
    const locals = [
      local("a", lit(0.3)),
      local("b", call("sqrt", read("a"))),
      local("out", construct(VEC2, mul(read("a"), read("b")), swizzle(read("c", VEC4), "w"))),
    ];
    const marked = markMediumPrecision(
      locals,
      [{ name: "out", mediumPrecision: true }],
      () => false,
    );
    expect(marked.locals.map((each) => each.mediumPrecision)).toEqual([true, true, true]);
    // `c` is carried into the stage: read, but no local of it.
    expect([...marked.medium].sort()).toEqual(["a", "b", "c", "out"]);
  });

  it("marks nothing for an output that needs high precision", () => {
    const locals = [local("a", lit(0.3)), local("out", read("a"))];
    expect(medium(locals, [{ name: "out", mediumPrecision: false }])).toEqual([]);
  });

  it("keeps a value at high when one of its readers needs it so", () => {
    const locals = [
      local("a", lit(0.3)),
      local("wave", call("sin", read("a"))),
      local("out", add(read("a"), read("wave"))),
    ];
    expect(medium(locals)).toEqual(["out", "wave"]);
  });

  it("gives a sampler the precision of what is read of it, and its coordinate high", () => {
    const locals = [
      local("at", input("uv", VEC2)),
      local("out", mul(sample("u_color", read("at", VEC2)), lit(2))),
    ];
    expect(medium(locals)).toEqual(["out", "u_color"]);
  });

  it("keeps a sampler at high when its texture moves the coordinate of another", () => {
    const locals = [
      local("motion", swizzle(sample("u_motion", input("uv", VEC2)), "xy")),
      local("out", sample("u_color", add(input("uv", VEC2), read("motion", VEC2)))),
    ];
    expect(medium(locals)).toEqual(["out", "u_color"]);
  });

  it("needs a condition, a divisor and a threshold at high precision", () => {
    const locals = [
      local("condition", lit(1)),
      local("divisor", lit(2)),
      local("edge", lit(3)),
      local("value", lit(4)),
      local(
        "out",
        select(
          gt(read("condition"), lit(0)),
          div(read("value"), read("divisor")),
          call("step", read("edge"), lit(0)),
        ),
      ),
    ];
    expect(medium(locals)).toEqual(["out", "value"]);
  });

  it("keeps what is made of an input with no digits to lose at high, until it is bounded", () => {
    const locals = [
      local("place", input("worldPosition", VEC3)),
      local("height", sub(swizzle(read("place", VEC3), "y"), read("ground"))),
      local("fade", call("saturate", read("height"))),
      local("out", mul(read("fade"), read("tint"))),
    ];
    expect(medium(locals)).toEqual(["fade", "out", "tint"]);
  });

  it("leaves integers and matrices at high", () => {
    const locals = [local("out", add(swizzle(column(read("frame", MAT4), 0), "x"), read("plain")))];
    expect(medium(locals)).toEqual(["out", "plain"]);
    const counted = [
      local("out", passingPrecision(pureRaw(FLOAT, "glsl", "float($0)", 1, read("count", INT)))),
    ];
    expect(medium(counted)).toEqual(["out"]);
  });

  it("takes code at its word: high for its arguments unless it passes precision", () => {
    const helper = pureRaw(FLOAT, "glsl", "helper($0)", 1, read("a"));
    expect(medium([local("out", helper)])).toEqual(["out"]);
    expect(medium([local("out", passingPrecision(helper))])).toEqual(["a", "out"]);
  });

  it("decides by structure: a number's value changes nothing", () => {
    const of = (value: number): string[] =>
      medium([local("out", mul(read("a"), authoredLit(value)))]);
    expect(of(0)).toEqual(of(1e6));
  });
});

describe("medium precision past the pass", () => {
  const pieces = [
    { position: 0.2, inverseSpan: 1e6, coefficients: [[1]] },
    { position: 0.5, inverseSpan: 2, coefficients: [[1], [2]] },
  ];

  it("computes a ramp's fractions at high precision, whose slope has no limit", () => {
    let next = 0;
    const locals = withRampsInCode(
      [{ ...local("out", ramp(read("heat"), [0], pieces)), mediumPrecision: true }],
      () => `n${String(next++)}`,
    );
    const [position, ...others] = locals;
    expect(position.expr).toEqual(read("heat"));
    expect(position.mediumPrecision).toBe(false);
    expect(others.map((each) => each.mediumPrecision)).toEqual([true, true]);
    expect(JSON.stringify(others.map((each) => each.expr))).not.toContain("heat");
  });

  it("keeps the numbers only medium values read apart from the ones read at high", () => {
    const constants = new FXProgramConstants("F");
    const expr = add(
      mul(read("a"), authoredLit(3)),
      call("step", authoredLit(0.25), input("worldY")),
    );
    constants.take([{ ...local("out", expr), mediumPrecision: true }], ["out"]);
    expect(constants.stored.arrays).toEqual([
      { name: "_NF", length: 1, values: [0.25, 0, 0, 0] },
      { name: "_MF", length: 1, values: [3, 0, 0, 0], mediumPrecision: true },
    ]);
  });
});
