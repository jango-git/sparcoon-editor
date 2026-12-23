import { describe, expect, it } from "vitest";

import { cameraFit, realSpan } from "../../src/domain/cameraFit";

describe("camera fit", () => {
  it("measures no less than a thing takes, wherever it is in the depth", () => {
    const distance = 8;
    for (const [at, depth] of [
      [1, 0.5],
      [1, -0.5],
      [-1, 0.5],
      [-1, -0.5],
    ] as const) {
      const seen = (at * distance) / (distance - depth);
      const [low, high] = realSpan([seen, seen], [-0.5, 0.5], distance);
      expect(low).toBeLessThanOrEqual(at + 1e-9);
      expect(high).toBeGreaterThanOrEqual(at - 1e-9);
      expect(high - low).toBeLessThan(0.3);
    }
  });

  it("frames every box whole, and no farther than that takes", () => {
    const boxes = [
      { right: [-1, 1], up: [0, 4], backward: [-1, 1] },
      { right: [2, 5], up: [0, 1], backward: [2, 3] },
    ] as const;
    const [halfWidth, halfHeight] = [0.8, 0.5];
    const { target, distance } = cameraFit(boxes, halfWidth, halfHeight);
    expect(target).toEqual({ right: 2, up: 2, backward: 1 });
    const shares = boxes.flatMap(({ right, up, backward }) =>
      backward.flatMap((depth) => {
        const away = distance - (depth - target.backward);
        return [
          ...right.map((each) => Math.abs(each - target.right) / (away * halfWidth)),
          ...up.map((each) => Math.abs(each - target.up) / (away * halfHeight)),
        ];
      }),
    );
    expect(Math.max(...shares)).toBeCloseTo(0.9);
  });
});
