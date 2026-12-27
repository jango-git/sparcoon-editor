import { describe, expect, it } from "vitest";

import { createEmptyGraph } from "../../src/domain/graphModel";
import { createDefaultEmitter, createInitialState } from "../../src/model/defaultDocuments";
import { drawnRenderGraphs } from "../../src/model/drawnGraphs";

describe("drawn render graphs", () => {
  it("are those of shown objects that are not left out, strips included", () => {
    const { scene } = createInitialState().source;
    const trailGraph = createEmptyGraph();
    const shown = { ...createDefaultEmitter("emitter_1", "Shown"), trailGraph };
    const hidden = { ...createDefaultEmitter("emitter_2", "Hidden"), hidden: true };
    const leftOut = createDefaultEmitter("emitter_3", "Left out");
    const emitters = [shown, hidden, leftOut];
    expect(drawnRenderGraphs({ ...scene, emitters, meshes: [] }, ["emitter_3"])).toEqual([
      shown.renderGraph,
      trailGraph,
    ]);
  });

  it("leave out an emitter's particles when it does not draw them", () => {
    const { scene } = createInitialState().source;
    const emitter = createDefaultEmitter("emitter_1", "Emitter");
    const { renderGraph } = emitter;
    const nodes = Object.fromEntries(
      Object.entries(renderGraph.nodes).map(([id, node]) => [
        id,
        node.type === "$out"
          ? { ...node, parameters: { ...node.parameters, drawParticles: false } }
          : node,
      ]),
    );
    const emitters = [{ ...emitter, renderGraph: { ...renderGraph, nodes } }];
    expect(drawnRenderGraphs({ ...scene, emitters, meshes: [] }, [])).toEqual([]);
  });
});
