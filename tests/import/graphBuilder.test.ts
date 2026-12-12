import { describe, expect, it } from "vitest";

import type { EditorGraph, GraphNode } from "../../src/domain/graphModel";
import { GraphKind } from "../../src/domain/nodePalette";
import { GraphBuilder, withNotes } from "../../src/import/graphBuilder";

function sources(): { nextId: (prefix: string) => string; nextSalt: () => number } {
  let id = 0;
  let salt = 0;
  return {
    nextId: (prefix) => `${prefix}_${String((id += 1))}`,
    nextSalt: () => salt++,
  };
}

function nodeOf(graph: EditorGraph, id: string): GraphNode {
  const node = Object.values(graph.nodes).find((candidate) => candidate.id === id);
  if (node === undefined) {
    throw new Error(`no node ${id}`);
  }
  return node;
}

describe("GraphBuilder", () => {
  it("wires sockets, keeps other inputs inline and fills in the node's defaults", () => {
    const { nextId, nextSalt } = sources();
    const builder = new GraphBuilder(GraphKind.Render, nextId, nextSalt);
    builder.section("Size");
    const ratio = builder.value("life-ratio");
    const size = builder.value("binary-op", { a: ratio, b: 2 }, { op: "multiply" });
    builder.bind("albedo", size);
    const graph = builder.build([]);
    const multiply = nodeOf(graph, size.node);
    expect(multiply.parameters).toMatchObject({ op: "multiply", b: 2 });
    expect(graph.connections).toEqual([
      expect.objectContaining({
        from: { nodeId: ratio.node, socketKey: "out" },
        to: { nodeId: size.node, socketKey: "a" },
      }),
    ]);
    expect(graph.comments.map((comment) => comment.text)).toEqual(["Size"]);
    expect(multiply.position.x).toBeGreaterThan(nodeOf(graph, ratio.node).position.x);
  });

  it("gives every random of an emitter its own salt across its graphs", () => {
    const { nextId, nextSalt } = sources();
    const behavior = new GraphBuilder(GraphKind.Behavior, nextId, nextSalt);
    const render = new GraphBuilder(GraphKind.Render, nextId, nextSalt);
    const salts = [behavior.random(0, 1), behavior.random(0, 1), render.random(0, 1)].map(
      (random, index) =>
        nodeOf((index < 2 ? behavior : render).build([]), random.node).parameters["salt"],
    );
    expect(new Set(salts).size).toBe(3);
  });

  it("throws on a node type the graph does not have", () => {
    const { nextId, nextSalt } = sources();
    const builder = new GraphBuilder(GraphKind.Render, nextId, nextSalt);
    expect(() => builder.add("no-such-node")).toThrow(/no-such-node/);
  });
});

describe("withNotes", () => {
  it("lists the notes in a comment above everything in the graph", () => {
    const { nextId, nextSalt } = sources();
    const builder = new GraphBuilder(GraphKind.Render, nextId, nextSalt);
    builder.section("Size");
    builder.value("life-ratio");
    const graph = builder.build([]);
    const noted = withNotes(graph, "comment_notes", ["Trails left out", "Lights left out"]);
    const notes = noted.comments.find((comment) => comment.id === "comment_notes");
    expect(notes?.text).toBe("Import notes:\n- Trails left out\n- Lights left out");
    const top = Math.min(...graph.comments.map((comment) => comment.position.y));
    expect((notes?.position.y ?? 0) + (notes?.size.height ?? 0)).toBeLessThan(top);
    expect(withNotes(graph, "comment_none", [])).toBe(graph);
  });
});
