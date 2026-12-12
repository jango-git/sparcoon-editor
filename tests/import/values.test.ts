import { describe, expect, it } from "vitest";

import type { Curve, Gradient } from "../../src/import/particleModel";
import { curveData, curveValueAt, gradientStops } from "../../src/import/values";

const LINEAR: Curve = [
  { time: 0, value: 0, inSlope: 1, outSlope: 1 },
  { time: 1, value: 1, inSlope: 1, outSlope: 1 },
];

const STEPPED: Curve = [
  { time: 0, value: 1, inSlope: 0, outSlope: Infinity },
  { time: 0.5, value: 0, inSlope: Infinity, outSlope: 0 },
  { time: 1, value: 0, inSlope: 0, outSlope: 0 },
];

describe("curveValueAt", () => {
  it("follows the keys' slopes, and holds a key's value up to the next for an infinite slope", () => {
    expect(curveValueAt(LINEAR, 0.25)).toBeCloseTo(0.25);
    expect(curveValueAt(STEPPED, 0.25)).toBe(1);
    expect(curveValueAt(STEPPED, 0.75)).toBe(0);
  });
});

describe("curveData", () => {
  it("keeps a straight curve as its two ends, scaled", () => {
    expect(curveData(LINEAR, 2).points).toEqual([
      { position: 0, value: 0, interpolation: "sharp" },
      { position: 1, value: 2, interpolation: "sharp" },
    ]);
  });

  it("adds points where a curve bends away from the line between its kept points", () => {
    const bent: Curve = [
      { time: 0, value: 0, inSlope: 4, outSlope: 4 },
      { time: 1, value: 0, inSlope: -4, outSlope: -4 },
    ];
    const points = curveData(bent, 1).points;
    expect(points.length).toBeGreaterThan(2);
    for (const point of points) {
      expect(point.value).toBeCloseTo(curveValueAt(bent, point.position));
    }
  });
});

describe("gradientStops", () => {
  const gradient = (fixed: boolean): Gradient => ({
    colorKeys: [
      { time: 0, color: [1, 1, 1, 1] },
      { time: 0.5, color: [0, 0, 0, 1] },
    ],
    alphaKeys: [
      { time: 0, alpha: 1 },
      { time: 1, alpha: 0 },
    ],
    fixed,
  });

  it("puts a linear stop at every color and alpha key", () => {
    const stops = gradientStops(gradient(false));
    expect(stops.map((stop) => stop.position)).toEqual([0, 0.5, 1]);
    expect(stops[1]?.color).toEqual([0, 0, 0, 0.5]);
  });

  it("steps a fixed gradient to the next key's color just past each key", () => {
    const stops = gradientStops(gradient(true));
    expect(stops.map((stop) => stop.position)).toEqual([0, 0.001, 0.5, 0.501, 1]);
    expect(stops[0]?.color.slice(0, 3)).toEqual([1, 1, 1]);
    expect(stops[1]?.color.slice(0, 3)).toEqual([0, 0, 0]);
    expect(stops[3]?.color[3]).toBe(0);
  });
});
