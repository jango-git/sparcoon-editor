import { describe, expect, it } from "vitest";

import { CocosObjects } from "../../src/import/cocos/cocosJson";
import {
  colorValueOf,
  rotationOfEuler,
  scalarOf,
  upperOf,
} from "../../src/import/cocos/cocosValues";
import { curveValueAt } from "../../src/import/values";

/** Keys Cocos Creator writes in its files. */
const TYPE = "__type__";
const ID = "__id__";

/** A key of a `RealCurve` as Cocos Creator saves one. */
function key(
  value: number,
  interpolationMode: number,
  leftTangent = 0,
  rightTangent = 0,
): Record<string, unknown> {
  return {
    [TYPE]: "cc.RealKeyframeValue",
    interpolationMode,
    tangentWeightMode: 0,
    value,
    rightTangent,
    leftTangent,
  };
}

const LINEAR = 0;
const CONSTANT = 1;
const CUBIC = 2;

function objectsOf(...objects: unknown[]): CocosObjects {
  const parsed = CocosObjects.parse(JSON.stringify(objects));
  if (parsed === undefined) {
    throw new Error("not a Cocos file");
  }
  return parsed;
}

describe("scalarOf", () => {
  it("reads each CurveRange mode, a curve through its reference and times its multiplier", () => {
    const objects = objectsOf(
      { [TYPE]: "cc.CurveRange", mode: 1, spline: { [ID]: 1 }, multiplier: 2 },
      {
        [TYPE]: "cc.RealCurve",
        _times: [0, 1],
        _values: [key(0, CUBIC, 0, 1), key(1, CUBIC, 1, 0)],
      },
    );
    const curve = scalarOf(objects, { [ID]: 0 });
    expect(curve).toEqual({
      kind: "curve",
      curve: [
        { time: 0, value: 0, inSlope: 0, outSlope: 1 },
        { time: 1, value: 1, inSlope: 1, outSlope: 0 },
      ],
      scale: 2,
    });
    expect(scalarOf(objects, { mode: 3, constantMin: 1, constantMax: 4 })).toEqual({
      kind: "range",
      min: 1,
      max: 4,
    });
    expect(scalarOf(objects, { mode: 0, constant: 3, multiplier: 5 })).toEqual({
      kind: "constant",
      value: 3,
    });
    expect(scalarOf(objects, undefined, 7)).toEqual({ kind: "constant", value: 7 });
  });

  it("runs a linear key straight to the next one and holds a constant key", () => {
    const objects = objectsOf({
      _times: [0, 0.5, 1],
      _values: [key(0, LINEAR, 9, 9), key(2, CONSTANT, 9, 9), key(4, CUBIC)],
    });
    const scalar = scalarOf(objects, { mode: 1, spline: { [ID]: 0 }, multiplier: 1 });
    if (scalar.kind !== "curve") {
      throw new Error("not a curve");
    }
    expect(curveValueAt(scalar.curve, 0.25)).toBeCloseTo(1);
    expect(curveValueAt(scalar.curve, 0.75)).toBe(2);
  });

  it("takes the upper bound where Cocos Creator reads a value without a random number", () => {
    expect(upperOf({ kind: "range", min: 1, max: 3 })).toEqual({ kind: "constant", value: 3 });
    expect(upperOf({ kind: "curveRange", min: [], max: [], scale: 2 })).toEqual({
      kind: "curve",
      curve: [],
      scale: 2,
    });
  });
});

describe("colorValueOf", () => {
  it("reads byte colors and fades a gradient to black and transparent past its keys", () => {
    const objects = objectsOf({
      colorKeys: [
        { color: { r: 255, g: 0, b: 0, a: 255 }, time: 0.2 },
        { color: { r: 0, g: 0, b: 255, a: 255 }, time: 0.8 },
      ],
      alphaKeys: [{ alpha: 255, time: 0 }],
      mode: 0,
    });
    expect(colorValueOf(objects, { _mode: 1, gradient: { [ID]: 0 } })).toEqual({
      kind: "gradient",
      gradient: {
        colorKeys: [
          { time: 0, color: [0, 0, 0, 1] },
          { time: 0.2, color: [1, 0, 0, 1] },
          { time: 0.8, color: [0, 0, 1, 1] },
          { time: 1, color: [0, 0, 0, 1] },
        ],
        alphaKeys: [{ time: 0, alpha: 1 }],
        fixed: false,
      },
    });
    expect(
      colorValueOf(objects, {
        _mode: 2,
        colorMin: { r: 0, g: 0, b: 0, a: 0 },
        colorMax: { r: 255, g: 255, b: 255, a: 255 },
      }),
    ).toEqual({ kind: "colorRange", min: [0, 0, 0, 0], max: [1, 1, 1, 1] });
  });

  it("reads a random color as an equal share of the gradient for each key", () => {
    const objects = objectsOf({
      colorKeys: [
        { color: { r: 255, g: 0, b: 0, a: 255 }, time: 0 },
        { color: { r: 0, g: 255, b: 0, a: 255 }, time: 0.9 },
      ],
      alphaKeys: [{ alpha: 51, time: 0.5 }],
    });
    expect(colorValueOf(objects, { _mode: 4, gradient: { [ID]: 0 } })).toEqual({
      kind: "randomColor",
      gradient: {
        colorKeys: [
          { time: 0.5, color: [1, 0, 0, 1] },
          { time: 1, color: [0, 1, 0, 1] },
        ],
        alphaKeys: [{ time: 1, alpha: 0.2 }],
        fixed: true,
      },
    });
  });
});

describe("rotationOfEuler", () => {
  it("matches Cocos Creator's Quat.fromEuler for angles about all three axes", () => {
    const [x, y, z] = [30, 50, 70].map((degrees) => (degrees * Math.PI) / 360);
    const [sx, cx, sy, cy, sz, cz] = [x, y, z].flatMap((half) => [
      Math.sin(half),
      Math.cos(half),
    ]) as [number, number, number, number, number, number];
    const expected = [
      sx * cy * cz + cx * sy * sz,
      cx * sy * cz + sx * cy * sz,
      cx * cy * sz - sx * sy * cz,
      cx * cy * cz - sx * sy * sz,
    ];
    rotationOfEuler([30, 50, 70]).forEach((component, index) => {
      expect(component).toBeCloseTo(expected[index] ?? 0);
    });
  });
});
