import { describe, expect, it } from "vitest";

import {
  localsOperationCount,
  operationCount,
} from "../../src/engine/core/codegen/operations.Internal";
import type { FXExpr } from "../../src/engine/core/ir/FXExpr";
import { add, div, lit, mul, raw, ref, swizzle } from "../../src/engine/core/ir/FXExprBuilder";
import { FX_FUNCTIONS } from "../../src/engine/core/ir/FXFunctions.Internal";
import type { FXValueType } from "../../src/engine/core/socket/FXValueType";
import { FX_VALUE_TYPES } from "../../src/engine/core/socket/FXValueType";

const { float: FLOAT, vec3: VEC3, vec4: VEC4, mat3: MAT3, mat4: MAT4 } = FX_VALUE_TYPES;

function input(name: string, type: FXValueType = FLOAT): FXExpr {
  return ref("targetInput", name, type);
}

function call(fn: string, type: FXValueType, ...args: FXExpr[]): FXExpr {
  return { kind: "call", type, fn, args };
}

function count(expression: FXExpr): number {
  return operationCount(expression, FX_FUNCTIONS);
}

describe("operationCount", () => {
  it("counts arithmetic, not data movement", () => {
    expect(count(swizzle(input("uv", FX_VALUE_TYPES.vec2), "x"))).toBe(0);
    expect(count(add(mul(lit(1), input("age")), lit(2)))).toBe(2);
  });

  it("counts an operator per component of its result, a divide as two", () => {
    expect(count(add(input("a", VEC3), input("b", VEC3)))).toBe(3);
    expect(count(div(input("a", VEC3), input("b", VEC3)))).toBe(6);
  });

  it("counts a matrix product per term", () => {
    expect(count(mul(input("m", MAT4), input("v", VEC4)))).toBe(16);
    expect(count(mul(input("m", MAT3), input("n", MAT3)))).toBe(27);
    expect(count(mul(input("m", MAT3), lit(2)))).toBe(9);
  });

  it("counts a call as its registry entry declares", () => {
    expect(count(call("sin", VEC3, input("a", VEC3)))).toBe(12);
    expect(count(call("dot", FLOAT, input("a", VEC3), input("b", VEC3)))).toBe(5);
    expect(count(call("noise", FLOAT, input("p", VEC3)))).toBeGreaterThan(100);
    expect(() => count(call("nothing", FLOAT))).toThrow(/no function of the registry/);
  });

  it("counts a raw as its author declared, its deps on top", () => {
    expect(count(raw(FLOAT, "glsl", "f($0)", 7, add(input("a"), lit(1))))).toBe(8);
  });

  it("sums the locals of a stage", () => {
    expect(
      localsOperationCount(
        [{ expr: add(input("a"), lit(1)) }, { expr: mul(input("b", VEC3), lit(2)) }],
        FX_FUNCTIONS,
      ),
    ).toBe(4);
  });
});
