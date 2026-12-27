import { describe, expect, it } from "vitest";

import type { FXBehaviorNode } from "../../src/engine/behavior/FXBehaviorNode";
import type { FXGraph } from "../../src/engine/core/FXGraph";
import { curveAnchors, sampleCurveAnchors } from "../../src/engine/core/nodes/FXCurveSampling";
import type { FXCurveData } from "../../src/engine/core/nodes/FXParamSpec";
import { DEFAULT_CURVE } from "../../src/engine/core/nodes/FXParamSpec";
import { fitCurve } from "../../src/engine/nodes-std/shared/curveFit";
import { FXCompilerBaseline } from "../../src/engine/render/compiler/FXCompilerBaseline";
import type { FXRenderNode } from "../../src/engine/render/FXRenderNode";
import { FX_PARTICLE_TARGET } from "../../src/engine/render/target/FXParticleRenderTarget";
import { bind, edge, graphOf, runKernel } from "../helpers/graphBuild";
import { behaviorRegistry, renderRegistry } from "../helpers/stdRegistry";

// The Curve node (`ramp`) remaps a scalar `t` through an editable smooth/sharp curve, compiled to
// the cheapest polynomials that draw it, in both backends alike.

const behavior = behaviorRegistry();
const render = renderRegistry();

/** constant(t) -> ramp; binds `out` into the float `positionX` slot, runs, reads it back. */
function rampAt(curve: FXCurveData | undefined, t: number): number {
  return rampNodeAt(behavior.create("ramp", curve === undefined ? undefined : { curve }), t);
}

function rampNodeAt(ramp: FXBehaviorNode, t: number): number {
  const graph = graphOf(
    { t: behavior.create("constant", { value: t, type: "float" }), ramp },
    [edge("t", "out", "ramp", "t")],
    [bind("positionX", "ramp", "out")],
  );
  return runKernel(graph).position[0];
}

/** constant(rgb) + ramp(alpha) -> combine-color -> albedo, on the render baseline compiler. */
function renderRampGraph(curve: FXCurveData | undefined): FXGraph<FXRenderNode> {
  return graphOf(
    {
      rgb: render.create("constant", { value: [1, 0, 0], type: "vec3" }),
      ramp: render.create("ramp", curve === undefined ? undefined : { curve }),
      combine: render.create("combine-color"),
    },
    [edge("rgb", "out", "combine", "rgb"), edge("ramp", "out", "combine", "alpha")],
    [bind("albedo", "combine", "color")],
  );
}

const sharp = (position: number, value: number): FXCurveData["points"][number] => ({
  position,
  value,
  interpolation: "sharp",
});
const smooth = (position: number, value: number): FXCurveData["points"][number] => ({
  position,
  value,
  interpolation: "smooth",
});

describe("curve node (ramp)", () => {
  it("passes the default identity curve straight through (out ~= t)", () => {
    // DEFAULT_CURVE: (0,0) -> (1,1). A straight line stays exact under discretization
    // (linear samples re-lerp exactly), whichever endpoints' smoothing.
    expect(rampAt(DEFAULT_CURVE, 0)).toBeCloseTo(0, 6);
    expect(rampAt(DEFAULT_CURVE, 0.25)).toBeCloseTo(0.25, 6);
    expect(rampAt(DEFAULT_CURVE, 0.5)).toBeCloseTo(0.5, 6);
    expect(rampAt(DEFAULT_CURVE, 1)).toBeCloseTo(1, 6);
    expect(rampAt(undefined, 0.5)).toBeCloseTo(0.5, 6); // no param -> same default
  });

  it("is a linear triangle when all anchors are sharp", () => {
    const tri: FXCurveData = { points: [sharp(0, 0), sharp(0.5, 1), sharp(1, 0)] };
    // The rising/falling edges are linear regions, so sampling is exact there.
    expect(rampAt(tri, 0.25)).toBeCloseTo(0.5, 6);
    expect(rampAt(tri, 0.75)).toBeCloseTo(0.5, 6);
  });

  it("a smooth arch bulges above the linear (sharp) reading of the same anchors", () => {
    const anchors: [number, number][] = [
      [0, 0],
      [0.5, 1],
      [1, 0],
    ];
    const smoothArch: FXCurveData = { points: anchors.map(([p, v]) => smooth(p, v)) };
    const sharpArch: FXCurveData = { points: anchors.map(([p, v]) => sharp(p, v)) };
    // At t=0.25 the sharp arch reads the linear 0.5; Catmull-Rom smoothing lifts it well above.
    expect(rampAt(sharpArch, 0.25)).toBeCloseTo(0.5, 6);
    expect(rampAt(smoothArch, 0.25)).toBeGreaterThan(0.55);
  });

  it("extrapolates flat outside [first, last] anchor", () => {
    const curve: FXCurveData = { points: [smooth(0.25, 0.2), smooth(0.75, 0.8)] };
    expect(rampAt(curve, 0)).toBeCloseTo(0.2, 6); // below first anchor -> first value
    expect(rampAt(curve, 1)).toBeCloseTo(0.8, 6); // above last anchor -> last value
  });

  it("a curve re-tuned through applyParams bakes into the next compile", () => {
    const ramp = behavior.create("ramp");
    ramp.applyParams?.({ curve: { points: [sharp(0, 1), sharp(1, 0)] } });
    expect(rampNodeAt(ramp, 0.25)).toBeCloseTo(0.75, 6);
  });

  it("rejects a malformed curve instead of baking NaN, and accepts a well-formed one", () => {
    const malformed = [
      { position: "x", value: 1 },
      { position: 0, value: Number.NaN },
      { position: 0, value: 0, interpolation: "wobbly" },
    ];
    for (const point of malformed) {
      expect(() => behavior.create("ramp", { curve: { points: [point] } })).toThrow(
        /FXNodeDefinition/,
      );
    }
    expect(() =>
      behavior.create("ramp", { curve: { points: [sharp(0, 0), smooth(1, 2)] } }),
    ).not.toThrow();
  });

  it("compiles to GLSL that reads a cubic's fraction from one local", () => {
    const arch: FXCurveData = { points: [smooth(0, 0), smooth(0.5, 1), smooth(1, 0)] };
    const body = new FXCompilerBaseline()
      .compile(renderRampGraph(arch), FX_PARTICLE_TARGET)
      .color.fragment.body.join("\n");
    expect(body.match(/clamp\(/g)).toHaveLength(2);
    expect(body).not.toContain("mix(");
  });

  it("stays exact on a curve no single polynomial draws", () => {
    const wiggle: FXCurveData = {
      points: Array.from({ length: 12 }, (_, index) => smooth(index / 11, index % 2)),
    };
    const anchors = curveAnchors(wiggle);
    for (let step = 0; step <= 40; step++) {
      expect(rampAt(wiggle, step / 40)).toBeCloseTo(sampleCurveAnchors(anchors, step / 40), 5);
    }
  });
});

describe("fitCurve", () => {
  const degrees = (curve: FXCurveData): number[] =>
    fitCurve(curve).pieces.map((piece) => piece.coefficients.length);

  /** The largest distance between `curve` and its fit, and the fit's lowest value. */
  function drawn(curve: FXCurveData): { error: number; lowest: number } {
    const anchors = curveAnchors(curve);
    const { start, pieces } = fitCurve(curve);
    let error = 0;
    let lowest = Infinity;
    for (let step = 0; step <= 1000; step++) {
      const t = step / 1000;
      const value = pieces.reduce((sum, { position, inverseSpan, coefficients }) => {
        const fraction = Math.min(Math.max((t - position) * inverseSpan, 0), 1);
        return sum + coefficients.reduceRight((power, [value]) => (power + value) * fraction, 0);
      }, start[0]);
      error = Math.max(error, Math.abs(value - sampleCurveAnchors(anchors, t)));
      lowest = Math.min(lowest, value);
    }
    return { error, lowest };
  }

  it("draws straight runs by lines, one for as many anchors as lie on it", () => {
    expect(degrees(DEFAULT_CURVE)).toEqual([1]);
    expect(degrees({ points: [sharp(0, 0), sharp(0.5, 1), sharp(1, 0)] })).toEqual([1, 1]);
    expect(
      degrees({ points: [sharp(0, 0), sharp(0.3, 0.3), sharp(0.7, 0.7), sharp(1, 1)] }),
    ).toEqual([1]);
  });

  it("draws a smooth span by one cubic, exactly", () => {
    const rise: FXCurveData = { points: [smooth(0, 0), smooth(0.6, 1), smooth(1, 0)] };
    expect(degrees(rise)).toEqual([3, 3]);
    expect(drawn(rise).error).toBeLessThan(1e-12);
  });

  it("spends nothing on a flat stretch", () => {
    expect(degrees({ points: [sharp(0, 1), sharp(1, 1)] })).toEqual([]);
    const held: FXCurveData = { points: [sharp(0, 0), sharp(0.2, 1), sharp(0.8, 1), sharp(1, 0)] };
    expect(degrees(held)).toEqual([1, 1]);
    expect(drawn(held).error).toBeLessThan(1e-12);
  });

  it("jumps where two anchors meet", () => {
    const { start, pieces } = fitCurve({
      points: [sharp(0, 0), sharp(0.5, 0), sharp(0.5, 1), sharp(1, 1)],
    });
    expect(start).toEqual([0]);
    expect(pieces).toEqual([{ position: 0.5, inverseSpan: 1e6, coefficients: [[1]] }]);
  });

  it("draws the part of a curve from 0 to 1", () => {
    const wide: FXCurveData = { points: [smooth(-0.5, 0), smooth(0.4, 2), smooth(1.5, -1)] };
    const { pieces } = fitCurve(wide);
    expect(pieces[0]?.position).toBe(0);
    expect(drawn(wide).error).toBeLessThan(2.5 / 256);
    expect(fitCurve({ points: [sharp(-2, 1), sharp(-1, 3)] })).toEqual({ start: [3], pieces: [] });
    expect(fitCurve({ points: [sharp(2, 1), sharp(3, 3)] })).toEqual({ start: [1], pieces: [] });
    expect(fitCurve({ points: [] })).toEqual({ start: [0], pieces: [] });
  });

  it("joins spans only within the tolerance and never below the curve's lowest value", () => {
    const eased: FXCurveData = {
      points: Array.from({ length: 11 }, (_, index) => smooth(index / 10, (1 - index / 10) ** 3)),
    };
    expect(degrees(eased).length).toBeLessThan(10);
    const { error, lowest } = drawn(eased);
    expect(error).toBeLessThan(1.1 / 256);
    expect(lowest).toBeGreaterThan(-1e-4);
  });
});
