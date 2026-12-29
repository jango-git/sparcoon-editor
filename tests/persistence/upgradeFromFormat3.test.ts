import { describe, expect, it } from "vitest";

import { findIncomingEdge } from "../../src/domain/graphEdges";
import type { EditorGraph } from "../../src/domain/graphModel";
import { readSpawnSinkConfig } from "../../src/domain/nodePalette";
import { SPAWN_SINK_ID } from "../../src/domain/sinkIdentity";
import type { EmitterDoc } from "../../src/model/editorState";
import { compileEmitter } from "../../src/persistence/exportCompile";
import { wrapProject } from "../../src/persistence/projectEnvelope";
import { loadedProject } from "../helpers/loadedProject";
import { createTestState } from "../helpers/testDocument";

type StoredNodes = Readonly<Record<string, { type: string; parameters: Record<string, unknown> }>>;
type Wire = readonly [from: string, to: string];

/** The endpoint written `node.socket`. */
function endpoint(text: string): { nodeId: string; socketKey: string } {
  const [nodeId = "", socketKey = ""] = text.split(".");
  return { nodeId, socketKey };
}

/** A format-3 behavior graph of `nodes`, both sinks added, wired by `wires` and spawn bindings. */
function behaviorGraph(
  nodes: StoredNodes,
  wires: readonly Wire[],
  spawn: Readonly<Record<string, string>>,
): unknown {
  const stored = {
    "out:spawn": { type: "$spawn", parameters: { expectedCapacity: 64 } },
    "out:update": { type: "$update", parameters: {} },
    life: { type: "lifetime", parameters: { min: 1, max: 1 } },
    ...nodes,
  };
  return {
    nodes: Object.fromEntries(
      Object.entries(stored).map(([id, node]) => [id, { id, ...node, position: { x: 0, y: 0 } }]),
    ),
    connections: wires.map(([from, to], index) => ({
      id: `conn_${(index + 1).toString()}`,
      from: endpoint(from),
      to: endpoint(to),
    })),
    outputBindings: Object.entries({ lifetime: "life.value", ...spawn }).map(([slot, from]) => ({
      slot,
      from: endpoint(from),
      phase: "spawn",
    })),
    attributes: [],
    comments: [],
  };
}

/** The first emitter of a format-3 project whose behavior graph is `graph`, loaded. */
async function upgraded(graph: unknown): Promise<EmitterDoc> {
  const { source } = createTestState();
  const [emitter] = source.scene.emitters;
  const loaded = await loadedProject(
    JSON.stringify({
      ...wrapProject({
        ...source,
        scene: {
          ...source.scene,
          emitters: [{ ...emitter, behaviorGraph: graph }],
        },
      }),
      version: 3,
    }),
  );
  expect(loaded).toBeDefined();
  return loaded!.scene.emitters[0];
}

/** What feeds `input` in `graph`, written `node.socket`, or as `type.socket` for an added node. */
function feeding(graph: EditorGraph, input: string): string | undefined {
  const { nodeId, socketKey } = endpoint(input);
  const from = findIncomingEdge(graph, {
    nodeId: nodeId === "spawn" ? SPAWN_SINK_ID : nodeId,
    socketKey,
  })?.from;
  return from === undefined ? undefined : `${from.nodeId}.${from.socketKey}`;
}

function nodeOf(output: string | undefined): string {
  return endpoint(output ?? "").nodeId;
}

const FILTERED = {
  type: "random-depth-point",
  parameters: {
    density: "surface",
    normalFilter: true,
    tries: "8",
    direction: [0, 2, 0],
    angle: 60,
    referenceDistance: 4,
  },
};

/** The spawn stage of `emitter`'s GPU program, which it must compile to. */
function gpuProgram(emitter: EmitterDoc): string {
  const program = compileEmitter(emitter).gpuProgram;
  expect(program).toBeDefined();
  return JSON.stringify(program);
}

describe("format 3 -> 4", () => {
  it("writes a depth point's normal filter out as nodes, and its tries on the sink", async () => {
    const emitter = await upgraded(
      behaviorGraph({ depth: FILTERED }, [], { position: "depth.position", kill: "depth.missed" }),
    );
    const graph = emitter.behaviorGraph;
    expect(graph.nodes["depth"].parameters).toEqual({ density: "surface", referenceDistance: 4 });
    expect(readSpawnSinkConfig(graph).birthTries).toBe(8);

    const either = nodeOf(feeding(graph, "spawn.kill"));
    expect(graph.nodes[either].parameters).toEqual({ op: "max" });
    expect(feeding(graph, `${either}.a`)).toBe("depth.missed");
    const rejected = nodeOf(feeding(graph, `${either}.b`));
    expect(graph.nodes[rejected].type).toBe("select");
    expect(graph.nodes[rejected].parameters["b"]).toBeCloseTo(0.5, 12);
    const facing = nodeOf(feeding(graph, `${rejected}.a`));
    expect(graph.nodes[facing].type).toBe("dot");
    expect(graph.nodes[facing].parameters["b"]).toEqual([0, 1, 0]);
    expect(feeding(graph, `${facing}.a`)).toBe("depth.normal");

    const program = gpuProgram(emitter);
    expect(program).toContain("fx_try < 8");
    expect(program).toMatch(/dot\([^;]*vec3\(0\.0, 1\.0, 0\.0\)\)/);
  });

  it("keeps a wired direction, a zero one as it was, and a wired angle", async () => {
    const emitter = await upgraded(
      behaviorGraph(
        {
          depth: FILTERED,
          up: { type: "constant", parameters: { type: "vec3", value: [1, 1, 0] } },
          limit: { type: "constant", parameters: { type: "float", value: 30 } },
        },
        [
          ["up.out", "depth.direction"],
          ["limit.out", "depth.angle"],
        ],
        { position: "depth.position", kill: "depth.missed" },
      ),
    );
    const graph = emitter.behaviorGraph;
    expect(feeding(graph, "depth.direction")).toBeUndefined();
    expect(feeding(graph, "depth.angle")).toBeUndefined();
    const rejected = nodeOf(feeding(graph, `${nodeOf(feeding(graph, "spawn.kill"))}.b`));
    const cosine = nodeOf(feeding(graph, `${rejected}.b`));
    expect(graph.nodes[cosine].parameters).toEqual({ op: "cos" });
    expect(feeding(graph, `${nodeOf(feeding(graph, `${cosine}.x`))}.a`)).toBe("limit.out");
    const unit = nodeOf(feeding(graph, `${nodeOf(feeding(graph, `${rejected}.a`))}.b`));
    expect(graph.nodes[unit].parameters).toEqual({ op: "divide" });
    expect(feeding(graph, `${unit}.a`)).toBe("up.out");
    const divisor = nodeOf(feeding(graph, `${unit}.b`));
    expect(graph.nodes[divisor].parameters).toEqual({ op: "equal", b: 0, ifTrue: 1 });
    const length = feeding(graph, `${divisor}.a`);
    expect(feeding(graph, `${divisor}.ifFalse`)).toBe(length);
    expect(feeding(graph, `${nodeOf(length)}.v`)).toBe("up.out");
    gpuProgram(emitter);
  });

  it("joins a missed that nothing read to the Kill", async () => {
    const depth = { type: "random-depth-point", parameters: { density: "screen" } };
    const alone = await upgraded(behaviorGraph({ depth }, [], { position: "depth.position" }));
    expect(feeding(alone.behaviorGraph, "spawn.kill")).toBe("depth.missed");
    expect(readSpawnSinkConfig(alone.behaviorGraph).birthTries).toBe(4);

    const { behaviorGraph: beside } = await upgraded(
      behaviorGraph({ depth, zero: { type: "constant", parameters: { value: 0 } } }, [], {
        position: "depth.position",
        kill: "zero.out",
      }),
    );
    const either = nodeOf(feeding(beside, "spawn.kill"));
    expect(feeding(beside, `${either}.a`)).toBe("zero.out");
    expect(feeding(beside, `${either}.b`)).toBe("depth.missed");
  });

  it("leaves what else reads the source of the Kill as it was", async () => {
    const emitter = await upgraded(
      behaviorGraph(
        {
          depth: { type: "random-depth-point", parameters: { density: "surface" } },
          chance: { type: "hash", parameters: { type: "float", salt: 3 } },
          moved: { type: "add-scaled-vector", parameters: { b: [0, 1, 0] } },
        },
        [
          ["chance.out", "depth.referenceDistance"],
          ["depth.position", "moved.a"],
          ["chance.out", "moved.scale"],
        ],
        { position: "moved.out", kill: "chance.out" },
      ),
    );
    const graph = emitter.behaviorGraph;
    const either = nodeOf(feeding(graph, "spawn.kill"));
    expect(feeding(graph, `${either}.a`)).toBe("chance.out");
    expect(feeding(graph, `${either}.b`)).toBe("depth.missed");
    expect(feeding(graph, "depth.referenceDistance")).toBe("chance.out");
    expect(feeding(graph, "moved.scale")).toBe("chance.out");
    expect(gpuProgram(emitter)).toContain("fx_try < 4");
  });

  it("leaves one try where missed is read by something else than the Kill", async () => {
    const { behaviorGraph: graph } = await upgraded(
      behaviorGraph(
        {
          depth: FILTERED,
          fallback: { type: "mix", parameters: { b: [0, 0, 0] } },
        },
        [
          ["depth.position", "fallback.a"],
          ["depth.missed", "fallback.t"],
        ],
        { position: "fallback.out" },
      ),
    );
    expect(feeding(graph, "spawn.kill")).toBeUndefined();
    expect(readSpawnSinkConfig(graph).birthTries).toBe(1);
    expect(feeding(graph, "fallback.t")).not.toBe("depth.missed");
  });

  it("keeps the other randoms of the Kill drawn once per birth", async () => {
    const { behaviorGraph: graph } = await upgraded(
      behaviorGraph(
        {
          depth: { type: "random-depth-point", parameters: { tries: "2" } },
          thinning: { type: "hash", parameters: { type: "float", salt: 11 } },
          chance: { type: "random", parameters: { type: "float", min: 0, max: 0.6 } },
          aside: { type: "hash", parameters: { type: "float", salt: 5 } },
          sum: { type: "binary-op", parameters: { op: "max" } },
          all: { type: "binary-op", parameters: { op: "max" } },
          size: { type: "add-scaled-vector", parameters: { b: [0, 1, 0] } },
        },
        [
          ["thinning.out", "sum.a"],
          ["chance.out", "sum.b"],
          ["sum.out", "all.a"],
          ["depth.missed", "all.b"],
          ["depth.position", "size.a"],
          ["aside.out", "size.scale"],
        ],
        { position: "size.out", kill: "all.out" },
      ),
    );
    const particle = nodeOf(feeding(graph, "thinning.seed"));
    expect(graph.nodes[particle].type).toBe("builtin-attribute");
    expect(feeding(graph, "thinning.seed")).toBe(`${particle}.id`);
    expect(feeding(graph, "chance.seed")).toBe(`${particle}.id`);
    expect(graph.nodes["chance"].type).toBe("hash");
    expect(graph.nodes["chance"].parameters).toMatchObject({ type: "float", min: 0, max: 0.6 });
    expect(feeding(graph, "aside.seed")).toBeUndefined();
    expect(feeding(graph, "depth.seed")).toBeUndefined();
  });

  it("gives every added node and wire an id of its own", async () => {
    const { behaviorGraph: graph } = await upgraded(
      behaviorGraph({ ["node_9"]: FILTERED }, [["node_9.position", "life.none"]], {
        position: "node_9.position",
        kill: "node_9.missed",
      }),
    );
    const ids = graph.connections.map((wire) => wire.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(Object.entries(graph.nodes).every(([id, node]) => node.id === id)).toBe(true);
    expect(graph.nodes["node_9"].type).toBe("random-depth-point");
  });

  it("passes a graph without a depth point through as it is", async () => {
    const graph = behaviorGraph({ thinning: { type: "hash", parameters: { type: "float" } } }, [], {
      kill: "thinning.out",
    });
    const { behaviorGraph: loaded } = await upgraded(graph);
    expect(readSpawnSinkConfig(loaded).birthTries).toBe(1);
    expect(feeding(loaded, "thinning.seed")).toBeUndefined();
  });
});
