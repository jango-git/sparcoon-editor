import { describe, expect, it } from "vitest";

import type { FXBehaviorNode } from "../../src/engine/behavior/FXBehaviorNode";
import { bind, graphOf, runKernel } from "../helpers/graphBuild";
import { behaviorRegistry } from "../helpers/stdRegistry";

/** A Quality node with 1, 2 and 3 for Low, Medium and High. */
const LEVEL_VALUES = { low: 1, medium: 2, high: 3 };

describe("the Quality node", () => {
  it("passes on the input of the level a behavior simulates at, in spawn and update", () => {
    const reg = behaviorRegistry();
    const valueAt = (quality: number, phase: "spawn" | "update"): number => {
      const nodes: Record<string, FXBehaviorNode> = {
        q: reg.create("quality", LEVEL_VALUES),
      };
      const graph = graphOf(nodes, [], [bind("positionX", "q", "out", phase)]);
      return runKernel(graph, { phase, quality, state: { lifecycle: [0, 1] } }).position[0];
    };
    for (const phase of ["spawn", "update"] as const) {
      expect([0, 1, 2].map((quality) => valueAt(quality, phase))).toEqual([1, 2, 3]);
    }
  });
});
