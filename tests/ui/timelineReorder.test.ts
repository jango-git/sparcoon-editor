import { describe, expect, it } from "vitest";

import { gapAt, indexAfterDrop } from "../../src/ui/panels/timelineReorder";

describe("dropping an emitter's row", () => {
  const edges = [
    { top: 0, bottom: 20 },
    { top: 20, bottom: 100 },
    { top: 100, bottom: 120 },
  ];

  it("takes the gap nearest to the pointer", () => {
    expect([-5, 9, 11, 59, 61, 109, 111, 500].map((y) => gapAt(edges, y))).toEqual([
      0, 0, 1, 1, 2, 2, 3, 3,
    ]);
  });

  it("counts the index without the row that moves", () => {
    expect([0, 1, 2, 3].map((gap) => indexAfterDrop(1, gap))).toEqual([0, 1, 1, 2]);
  });
});
