import { describe, expect, it } from "vitest";

import { SPAWN_SINK_ID } from "../../src/domain/sinkIdentity";
import { SPAWN_TRY_GPU_SIMULATION_PARAM } from "../../src/domain/sinkMeta";
import { addReaction } from "../../src/model/commands";
import { createDefaultEmitter } from "../../src/model/defaultDocuments";
import type { EmitterDoc, SourceState } from "../../src/model/editorState";
import { Store } from "../../src/model/store";
import { compileProject } from "../../src/persistence/exportCompile";
import { emitProjectModule } from "../../src/persistence/exportTypeScript";
import { createTestState } from "../helpers/testDocument";

function sourceOf(emitters: readonly EmitterDoc[]): SourceState {
  const { source } = createTestState();
  return { ...source, scene: { ...source.scene, emitters } };
}

function webgl2(source: SourceState): SourceState {
  return { ...source, webgl2Only: true };
}

/** The starter emitter with its GPU simulation switched off. */
function onCPU(emitter: EmitterDoc): EmitterDoc {
  const { nodes } = emitter.behaviorGraph;
  const sink = nodes[SPAWN_SINK_ID];
  const parameters = { ...sink.parameters, [SPAWN_TRY_GPU_SIMULATION_PARAM]: false };
  return {
    ...emitter,
    behaviorGraph: {
      ...emitter.behaviorGraph,
      nodes: { ...nodes, [SPAWN_SINK_ID]: { ...sink, parameters } },
    },
  };
}

describe("WebGL2-only export", () => {
  it("ships an emitter the GPU simulates without WebGL1 shaders and CPU simulation", () => {
    const source = sourceOf([createDefaultEmitter("sparks", "Sparks")]);
    expect(emitProjectModule(source)).toContain("render: { baseline: render0Baseline, standard:");
    const module = emitProjectModule(webgl2(source));
    expect(module).not.toMatch(/baseline/i);
    expect(module).toContain("render: { standard: render0Standard },");
    expect(module).toContain("const behavior0: FXBehaviorInterface = {");
    expect(module).toContain("gpuBehavior: gpuKernel0,");
    expect(module).not.toContain("FXBehaviorArtifact");
    expect(module).not.toMatch(/^ {2}(spawn|update)\(/m);
  });

  it("keeps the CPU simulation of an emitter that has no other", () => {
    const module = emitProjectModule(
      webgl2(sourceOf([onCPU(createDefaultEmitter("sparks", "Sparks"))])),
    );
    expect(module).toContain("const behavior0: FXBehaviorArtifact = {");
    expect(module).not.toContain("FXBehaviorInterface");
    expect(module).not.toMatch(/baseline/i);
  });

  it("keeps the CPU simulation of an emitter others react to", () => {
    const state = createTestState();
    state.source = sourceOf([
      createDefaultEmitter("shell", "Shell"),
      createDefaultEmitter("sparks", "Sparks"),
    ]);
    const store = new Store(state);
    addReaction(store, "sparks", "shell", "death", { kind: "burst", count: 2 });
    const { emitters } = compileProject(webgl2(store.getSource()));
    expect(emitters.map(({ emitter, ir }) => [emitter.id, ir.simulatesOnCPU])).toEqual([
      ["shell", true],
      ["sparks", false],
    ]);
  });

  it("ships the same Standard shaders and GPU simulation as an export for both", () => {
    const source = sourceOf([createDefaultEmitter("sparks", "Sparks")]);
    const [both] = compileProject(source).emitters;
    const [only] = compileProject(webgl2(source)).emitters;
    expect(only.ir.shaders).toEqual({ standard: both.ir.shaders.standard });
    expect(only.ir.gpuProgram).toEqual(both.ir.gpuProgram);
  });
});
