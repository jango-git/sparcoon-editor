import { describe, expect, it } from "vitest";

import type { GraphNode } from "../../src/domain/graphModel";
import { addConnection, addNode, updateNodeParam } from "../../src/model/commands";
import { createInitialState } from "../../src/model/defaultDocuments";
import { Store } from "../../src/model/store";

const freshStore = (): Store => new Store(createInitialState());

const timelineValue = (id: string, name: string): GraphNode => ({
  id,
  type: "timeline-value",
  parameters: { name, value: 1 },
  position: { x: 0, y: 0 },
});

const paramValue = (store: Store, id: string): unknown =>
  store.getSource().scene.emitters[0].renderGraph.nodes[id].parameters["value"];

describe("updateNodeParam: live edits", () => {
  it("applies the value but records no new history entry when live is true", () => {
    const store = freshStore();
    addNode(store, "renderGraph", timelineValue("tv1", "size"));
    const undoDepthAfterAdd = countUndoSteps(store);

    updateNodeParam(store, "renderGraph", "tv1", "value", 5, true);

    expect(paramValue(store, "tv1")).toBe(5);
    expect(countUndoSteps(store)).toBe(undoDepthAfterAdd);
  });

  it("several live steps plus a final non-live commit record exactly one undo step for the whole gesture", () => {
    const store = freshStore();
    addNode(store, "renderGraph", timelineValue("tv1", "size"));

    // Simulate a NumberControl scrub: intermediate live steps, then one commit at release.
    updateNodeParam(store, "renderGraph", "tv1", "value", 2, true);
    updateNodeParam(store, "renderGraph", "tv1", "value", 3, true);
    updateNodeParam(store, "renderGraph", "tv1", "value", 4, true);
    updateNodeParam(store, "renderGraph", "tv1", "value", 4);

    expect(paramValue(store, "tv1")).toBe(4);
    store.undo();
    // One step back to the value from before the whole gesture (1), not the 2 or 3 in between.
    expect(paramValue(store, "tv1")).toBe(1);
  });

  it("without live, every call records its own history entry", () => {
    const store = freshStore();
    addNode(store, "renderGraph", timelineValue("tv1", "size"));

    updateNodeParam(store, "renderGraph", "tv1", "value", 2);
    updateNodeParam(store, "renderGraph", "tv1", "value", 3);

    expect(paramValue(store, "tv1")).toBe(3);
    store.undo();
    expect(paramValue(store, "tv1")).toBe(2);
    store.undo();
    expect(paramValue(store, "tv1")).toBe(1);
  });
});

/** Counts how many undo steps are available by draining and restoring the stack. */
function countUndoSteps(store: Store): number {
  let count = 0;
  while (store.canUndo) {
    store.undo();
    count++;
  }
  for (let i = 0; i < count; i++) {
    store.redo();
  }
  return count;
}

describe("updateNodeParam: vertex attributes of a mesh point", () => {
  const WAVE = { name: "_wave", type: "float" };
  const UV = { name: "uv", type: "vec2" };

  it("takes the wires of a removed attribute with it, and leaves the others", () => {
    const store = freshStore();
    addNode(store, "behaviorGraph", {
      id: "point",
      type: "random-mesh-point",
      parameters: { mesh: "rock", attributes: [WAVE, UV] },
      position: { x: 0, y: 0 },
    });
    for (const socketKey of ["_wave", "uv", "normal"]) {
      addConnection(store, "behaviorGraph", {
        id: socketKey,
        from: { nodeId: "point", socketKey },
        to: { nodeId: "elsewhere", socketKey },
      });
    }
    const wired = (): readonly string[] =>
      store
        .getSource()
        .scene.emitters[0].behaviorGraph.connections.filter(({ from }) => from.nodeId === "point")
        .map(({ id }) => id);

    updateNodeParam(store, "behaviorGraph", "point", "attributes", [UV]);
    expect(wired()).toEqual(["uv", "normal"]);
    updateNodeParam(store, "behaviorGraph", "point", "mesh", "stone");
    expect(wired()).toEqual(["uv", "normal"]);
    store.undo();
    store.undo();
    expect(wired()).toEqual(["_wave", "uv", "normal"]);
  });
});
