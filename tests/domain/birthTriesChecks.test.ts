import { describe, expect, it } from "vitest";

import { SPAWN_SINK_ID, SPAWN_TRIES_PARAM } from "../../src/domain/nodePalette";
import { createDefaultEmitter } from "../../src/model/defaultDocuments";
import type { EmitterDoc } from "../../src/model/editorState";
import { compileEmitter } from "../../src/persistence/exportCompile";

/** The starter emitter with a node of `type` wired to its spawn Kill and `tries` on the sink. */
function rejecting(type: string, tries: string): EmitterDoc {
  const emitter = createDefaultEmitter("emitter_1", "Emitter");
  const { behaviorGraph } = emitter;
  const sink = behaviorGraph.nodes[SPAWN_SINK_ID];
  return {
    ...emitter,
    behaviorGraph: {
      ...behaviorGraph,
      nodes: {
        ...behaviorGraph.nodes,
        [SPAWN_SINK_ID]: {
          ...sink,
          parameters: { ...sink.parameters, [SPAWN_TRIES_PARAM]: tries },
        },
        killer: { id: "killer", type, parameters: {}, position: { x: 0, y: 0 } },
      },
      outputBindings: [
        ...behaviorGraph.outputBindings,
        { slot: "kill", from: { nodeId: "killer", socketKey: "out" }, phase: "spawn" },
      ],
    },
  };
}

describe("the tries of a birth", () => {
  const warnings = (emitter: EmitterDoc): (string | undefined)[][] =>
    compileEmitter(emitter)
      .warnings.filter((warning) => warning.code === "unchanging-birth-tries")
      .map((warning) => [warning.code, warning.nodeId]);

  it("warn on the spawn sink where its Kill reads nothing random", () => {
    expect(warnings(rejecting("quality", "8"))).toEqual([
      ["unchanging-birth-tries", SPAWN_SINK_ID],
    ]);
  });

  it("do not warn where another try can end otherwise, or none is asked for", () => {
    expect(warnings(rejecting("hash", "8"))).toEqual([]);
    expect(warnings(rejecting("quality", "1"))).toEqual([]);
  });
});
