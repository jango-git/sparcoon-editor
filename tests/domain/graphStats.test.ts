import { describe, expect, it } from "vitest";

import { createEmptyGraph, type EditorGraph } from "../../src/domain/graphModel";
import {
  computeNodeOperations,
  computeReachableNodeCount,
  isCountedNodeType,
} from "../../src/domain/graphStats";
import { GraphKind } from "../../src/domain/nodePalette";

function makeNode(
  id: string,
  type: string,
  parameters: Record<string, unknown> = {},
): EditorGraph["nodes"][string] {
  return { id, type, parameters, position: { x: 0, y: 0 } };
}

/** `a + b` over two constants of `type`, bound to albedo, plus an unconnected `orphan`. */
function addGraph(type: "float" | "vec3"): EditorGraph {
  const value = (n: number): number | number[] => (type === "float" ? n : [n, n, n]);
  return {
    ...createEmptyGraph(),
    nodes: {
      a: makeNode("a", "constant", { type, value: value(1) }),
      b: makeNode("b", "constant", { type, value: value(2) }),
      add: makeNode("add", "binary-op", { op: "add" }),
      orphan: makeNode("orphan", "constant"),
    },
    connections: [
      { id: "c1", from: { nodeId: "a", socketKey: "out" }, to: { nodeId: "add", socketKey: "a" } },
      { id: "c2", from: { nodeId: "b", socketKey: "out" }, to: { nodeId: "add", socketKey: "b" } },
    ],
    outputBindings: [{ slot: "albedo", from: { nodeId: "add", socketKey: "out" } }],
  };
}

const SETTING = { host: "particle", simulationSpace: "world" } as const;

describe("computeReachableNodeCount", () => {
  it("counts only reachable nodes, excluding an unconnected extra node", () => {
    expect(computeReachableNodeCount(GraphKind.Render, addGraph("vec3"))).toBe(3);
  });

  it("is zero for a graph with nothing wired to an output", () => {
    const graph: EditorGraph = {
      ...createEmptyGraph(),
      nodes: { a: makeNode("a", "constant") },
    };
    expect(computeReachableNodeCount(GraphKind.Render, graph)).toBe(0);
  });
});

describe("computeNodeOperations", () => {
  it("counts every node regardless of reachability, at the width the graph resolves", () => {
    const graph: EditorGraph = {
      ...createEmptyGraph(),
      nodes: {
        a: makeNode("a", "constant", { type: "vec3", value: [1, 2, 3] }),
        add: makeNode("add", "binary-op", { op: "add" }),
      },
      connections: [
        {
          id: "c1",
          from: { nodeId: "a", socketKey: "out" },
          to: { nodeId: "add", socketKey: "a" },
        },
      ],
      outputBindings: [],
    };
    const counts = computeNodeOperations(GraphKind.Render, graph, SETTING);
    expect(counts.get("a")).toBe(0);
    expect(counts.get("add")).toBe(3);
  });

  it("follows a node's structural param", () => {
    const graph = (op: string): EditorGraph => ({
      ...createEmptyGraph(),
      nodes: { add: makeNode("add", "binary-op", { op }) },
    });
    const add = computeNodeOperations(GraphKind.Render, graph("add"), SETTING).get("add");
    const power = computeNodeOperations(GraphKind.Render, graph("power"), SETTING).get("add");
    expect(power).toBeGreaterThan(add ?? 0);
  });

  it("leaves out a sink, which is no engine node", () => {
    const graph: EditorGraph = {
      ...createEmptyGraph(),
      nodes: { out: makeNode("out", "$out") },
    };
    expect(computeNodeOperations(GraphKind.Render, graph, SETTING).has("out")).toBe(false);
    expect(isCountedNodeType(GraphKind.Render, "$out")).toBe(false);
    expect(isCountedNodeType(GraphKind.Render, "binary-op")).toBe(true);
  });

  it("reads the behavior targets' inputs for a behavior graph", () => {
    const graph: EditorGraph = {
      ...createEmptyGraph(),
      nodes: { integrate: makeNode("integrate", "integrate-motion") },
    };
    expect(computeNodeOperations(GraphKind.Behavior, graph, SETTING).get("integrate")).toBe(6);
  });
});
