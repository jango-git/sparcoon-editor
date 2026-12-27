import * as sparcoon from "sparcoon";
import type * as three from "three";
import { describe, expect, it } from "vitest";

import { createEditApi } from "../../src/agent/editApi";
import { liveSession } from "../../src/agent/transaction.Internal";
import { sceneView } from "../../src/agent/views";
import { UPDATE_SINK_ID } from "../../src/domain/sinkIdentity";
import { createDefaultEmitter, createInitialState } from "../../src/model/defaultDocuments";
import { Store } from "../../src/model/store";
import { emitProjectModule } from "../../src/persistence/exportTypeScript";
import { normalizeSource } from "../../src/persistence/loadState";
import { loadModule } from "../helpers/loadModule";

/** Emitters `emitter_a` and `emitter_b`, `emitter_a` raising `hit` on every update. */
function setup(): { store: Store; api: ReturnType<typeof createEditApi> } {
  const state = createInitialState();
  const emitters = [createDefaultEmitter("emitter_a", "A"), createDefaultEmitter("emitter_b", "B")];
  state.source = {
    ...state.source,
    scene: { ...state.source.scene, emitters, activeEmitterId: "emitter_a" },
  };
  const store = new Store(state);
  const api = createEditApi(liveSession(store));
  const graph = api.graph("emitter_a", "behavior");
  graph.addSignal("hit");
  const one = graph.addNode("constant", { params: { type: "float", value: 1 } });
  graph.connect({ node: one, socket: "out" }, { node: UPDATE_SINK_ID, socket: "signal:hit" });
  return { store, api };
}

type ExportedEffect = three.Group & {
  play(): void;
  dispose(): void;
  getEmitter(name: string): { particleCount: number } | undefined;
};

describe("signals", () => {
  it("declares a signal as an Update input and lists it on the graph", () => {
    const { api } = setup();
    const graph = api.graph("emitter_a", "behavior");
    expect(graph.get().signals).toEqual(["hit"]);
    const inputs = graph.describeNode(UPDATE_SINK_ID).inputs.map((input) => input.key);
    expect(inputs).toContain("signal:hit");
    expect(() => graph.addSignal("hit")).toThrow(/not added/);
    expect(() => graph.addSignal("2x")).toThrow(/not added/);
    expect(() => api.graph("emitter_a", "render").addSignal("x")).toThrow(/behavior graph/);
  });

  it("adds a reaction on a declared signal and refuses an undeclared one", () => {
    const { store, api } = setup();
    const id = api.timeline.addBurstOnSignal("emitter_b", "emitter_a", "hit", 3);
    expect(sceneView(store.getSource()).emitters[1]?.reactions[0]).toMatchObject({
      id,
      on: { signal: "hit" },
    });
    expect(() => api.timeline.addBurstOnSignal("emitter_b", "emitter_a", "miss", 3)).toThrow(
      /raises no signal "miss"/,
    );
    expect(() => api.timeline.updateReaction("emitter_b", id, { on: { signal: "miss" } })).toThrow(
      /raises no signal "miss"/,
    );
  });

  it("renames a signal with its wire and the reactions on it, and removes its wire", () => {
    const { store, api } = setup();
    api.timeline.addBurstOnSignal("emitter_b", "emitter_a", "hit", 3);
    const graph = api.graph("emitter_a", "behavior");
    graph.renameSignal("hit", "impact");
    expect(graph.get().signals).toEqual(["impact"]);
    expect(graph.get().edges.some((edge) => edge.to.socket === "signal:impact")).toBe(true);
    expect(sceneView(store.getSource()).emitters[1]?.reactions[0]?.on).toEqual({
      signal: "impact",
    });
    graph.removeSignal("impact");
    expect(graph.get().signals).toEqual([]);
    expect(graph.get().edges.some((edge) => edge.to.socket.startsWith("signal:"))).toBe(false);
    expect(sceneView(store.getSource()).emitters[1]?.reactions).toHaveLength(1);
  });

  it("keeps signals and reactions on them through a save and load", () => {
    const { store, api } = setup();
    api.timeline.addBurstOnSignal("emitter_b", "emitter_a", "hit", 3);
    const loaded = normalizeSource(JSON.parse(JSON.stringify(store.getSource())));
    expect(loaded?.scene.emitters[1]?.reactions[0]?.on).toEqual({ signal: "hit" });
    const sink = loaded?.scene.emitters[0]?.behaviorGraph.nodes[UPDATE_SINK_ID];
    expect(sink?.parameters["signals"]).toEqual(["hit"]);
  });

  it("ships a reaction on a signal, which spawns on every update raising it", () => {
    const { store, api } = setup();
    api.timeline.addBurstOnSignal("emitter_b", "emitter_a", "hit", 3);
    const text = emitProjectModule(store.getSource());
    expect(text).toContain('"source":0,"on":{"signal":"hit"}');
    const Effect = loadModule(text)["Effect"] as new (
      assets: Record<string, never>,
    ) => ExportedEffect;
    const effect = new Effect({});
    try {
      effect.play();
      for (let tick = 0; tick < 6; tick += 1) {
        sparcoon.FXWorld.update(0.125);
      }
      const a = effect.getEmitter("A")?.particleCount ?? 0;
      const b = effect.getEmitter("B")?.particleCount ?? 0;
      expect(a).toBeGreaterThan(0);
      expect(b).toBeGreaterThan(a);
    } finally {
      effect.dispose();
    }
  });

  it("leaves out of the export a reaction on a signal its source does not raise", () => {
    const { store, api } = setup();
    api.timeline.addBurstOnSignal("emitter_b", "emitter_a", "hit", 3);
    api.graph("emitter_a", "behavior").removeSignal("hit");
    expect(emitProjectModule(store.getSource())).not.toContain('"signal":"hit"');
  });
});
