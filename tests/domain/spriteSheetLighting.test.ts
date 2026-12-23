import { describe, expect, it } from "vitest";

import { createEmptyGraph, type EditorGraph } from "../../src/domain/graphModel";
import { separateLightingWarnings } from "../../src/domain/spriteSheetLighting";

type Wire = readonly [from: string, to: string, socketKey: string];

/** A render graph of `nodes` by id, each a type and its values, with the output fed by `drawn`. */
function graph(
  nodes: Readonly<Record<string, readonly [string, Readonly<Record<string, unknown>>?]>>,
  wires: readonly Wire[],
  drawn: readonly [nodeId: string, socketKey: string],
): EditorGraph {
  return {
    ...createEmptyGraph(),
    nodes: Object.fromEntries(
      Object.entries(nodes).map(([id, [type, parameters = {}]]) => [
        id,
        { id, type, parameters, position: { x: 0, y: 0 } },
      ]),
    ),
    connections: wires.map(([from, to, socketKey], index) => ({
      id: `wire_${String(index)}`,
      from: { nodeId: from, socketKey: nodes[from][0] === "constant" ? "out" : "color" },
      to: { nodeId: to, socketKey },
    })),
    outputBindings: [{ slot: "albedo", from: { nodeId: drawn[0], socketKey: drawn[1] } }],
  };
}

const COLOR = ["constant", { type: "color", value: [1, 0.5, 0, 1] }] as const;

describe("warnings of a bake with separate lighting", () => {
  it("has none for a color that ends in a lighting node, a route after it included", () => {
    const lit = graph(
      { lit: ["half-lit-shading"], color: COLOR },
      [["color", "lit", "color"]],
      ["lit", "color"],
    );
    const routed: EditorGraph = {
      ...lit,
      nodes: {
        ...lit.nodes,
        route: { id: "route", type: "$route", parameters: {}, position: { x: 0, y: 0 } },
      },
      connections: [
        ...lit.connections,
        {
          id: "routed",
          from: { nodeId: "lit", socketKey: "color" },
          to: { nodeId: "route", socketKey: "in" },
        },
      ],
      outputBindings: [{ slot: "albedo", from: { nodeId: "route", socketKey: "out" } }],
    };
    expect(separateLightingWarnings([lit, routed])).toEqual([]);
  });

  it("tells of an object without lighting, once", () => {
    const unlit = graph({ color: COLOR, idle: ["lambert-shading"] }, [], ["color", "out"]);
    expect(separateLightingWarnings([unlit, unlit])).toEqual(["unlit"]);
  });

  it("tells of emission, wired or set on the node", () => {
    const wired = graph(
      { lit: ["lambert-shading"], color: COLOR },
      [["color", "lit", "emission"]],
      ["lit", "color"],
    );
    const set = graph(
      { lit: ["lambert-shading", { emission: [0, 0, 1, 1] }] },
      [],
      ["lit", "color"],
    );
    const black = graph(
      { lit: ["lambert-shading", { emission: [0, 0, 0, 1] }] },
      [],
      ["lit", "color"],
    );
    expect(separateLightingWarnings([wired])).toEqual(["glow"]);
    expect(separateLightingWarnings([set])).toEqual(["glow"]);
    expect(separateLightingWarnings([black])).toEqual([]);
  });

  it("tells of a color changed after its lighting node", () => {
    const changed = graph(
      { lit: ["lambert-shading"], color: COLOR, blend: ["blend"] },
      [
        ["lit", "blend", "base"],
        ["color", "blend", "blend"],
      ],
      ["blend", "color"],
    );
    expect(separateLightingWarnings([changed])).toEqual(["recolored"]);
  });
});
