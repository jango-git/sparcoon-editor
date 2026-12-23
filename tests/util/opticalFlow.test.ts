import { describe, expect, it } from "vitest";

import { type FlowImage, opticalFlow, warped } from "../../src/util/opticalFlow";

const SIDE = 64;

/** Soft blobs, moved by (`x`, `y`) pixels. */
function blobs(x: number, y: number): FlowImage {
  const plane = new Float32Array(SIDE * SIDE);
  for (const [left, top, radius] of [
    [28, 30, 7],
    [38, 36, 5],
    [30, 40, 4],
  ] as const) {
    for (let at = 0; at < plane.length; at += 1) {
      const across = (at % SIDE) - left - x;
      const down = Math.floor(at / SIDE) - top - y;
      plane[at] += Math.exp(-(across ** 2 + down ** 2) / radius ** 2);
    }
  }
  return { side: SIDE, channels: [plane] };
}

function difference(one: FlowImage, other: FlowImage): number {
  return one.channels[0].reduce((sum, value, at) => sum + (value - other.channels[0][at]) ** 2, 0);
}

describe("optical flow", () => {
  it("finds which way the content goes", () => {
    const flow = opticalFlow(blobs(0, 0), blobs(6, -3));
    const middle = 33 * SIDE + 34;
    expect(flow.x[middle]).toBeCloseTo(6, 0);
    expect(flow.y[middle]).toBeCloseTo(-3, 0);
  });

  it("brings both images to the one halfway between them", () => {
    const from = blobs(0, 0);
    const to = blobs(6, -3);
    const flow = opticalFlow(from, to);
    const halfway = blobs(3, -1.5);
    const before = difference(from, halfway);
    expect(difference(warped(from, flow, -0.5), halfway)).toBeLessThan(before / 20);
    expect(difference(warped(to, flow, 0.5), halfway)).toBeLessThan(before / 20);
  });

  it("is still where nothing changes", () => {
    const flow = opticalFlow(blobs(0, 0), blobs(0, 0));
    expect(Math.max(...flow.x.map(Math.abs), ...flow.y.map(Math.abs))).toBe(0);
  });
});
