import { fxAcquireVariantGeometry } from "sparcoon/helpers";
import { describe, expect, it } from "vitest";

import {
  artifactMeshNames,
  coerceGeometrySource,
  RENDER_VARIANTS_PARAM,
  toArtifactGeometrySource,
  VARIANTS_GEOMETRY,
  variantThresholds,
} from "../../src/domain/geometrySource";
import type { EditorGraph } from "../../src/domain/graphModel";
import { serializeGraph } from "../../src/domain/serialize";
import { RENDER_SINK_ID, RENDER_SINK_TYPE } from "../../src/domain/sinkIdentity";
import { readRenderSinkConfig, renderGraphVariants, sinkMeta } from "../../src/domain/sinkMeta";

const slotsOf = (options: Parameters<typeof sinkMeta>[1]): string[] =>
  sinkMeta(RENDER_SINK_TYPE, options).inputs.map((socket) => socket.key);

/** A render graph of a sink with `parameters`, its `variant` slot wired from a constant
 *  `variantFrom` when given. */
function sinkWith(parameters: Record<string, unknown>, variantFrom?: string): EditorGraph {
  return {
    attributes: [],
    connections: [],
    outputBindings:
      variantFrom === undefined
        ? []
        : [{ slot: "variant", from: { nodeId: variantFrom, socketKey: "out" } }],
    nodes: {
      [RENDER_SINK_ID]: {
        id: RENDER_SINK_ID,
        type: RENDER_SINK_TYPE,
        position: { x: 0, y: 0 },
        parameters,
      },
      ...(variantFrom === undefined
        ? {}
        : {
            [variantFrom]: {
              id: variantFrom,
              type: "constant",
              position: { x: 0, y: 0 },
              parameters: { type: "float", value: 1 },
            },
          }),
    },
  } as unknown as EditorGraph;
}

const VARIANTS = {
  geometry: VARIANTS_GEOMETRY,
  variants: [
    { mesh: "Rock", weight: 1 },
    { mesh: "", weight: 5 },
    { mesh: "Chunk", weight: 3 },
  ],
};

describe("render sink variants", () => {
  it("offers variants to a particle emitter and not to a VFX mesh", () => {
    const particle = sinkMeta(RENDER_SINK_TYPE).params["geometry"];
    const mesh = sinkMeta(RENDER_SINK_TYPE, { renderHost: "mesh" }).params["geometry"];
    expect(particle.type === "enum" && particle.options).toContain(VARIANTS_GEOMETRY);
    expect(mesh.type === "enum" && mesh.options).not.toContain(VARIANTS_GEOMETRY);
  });

  it("shows the variant slot and the list only for variants", () => {
    expect(slotsOf({})).not.toContain("variant");
    expect(sinkMeta(RENDER_SINK_TYPE).customParams).toBeUndefined();
    expect(slotsOf({ variants: true })).toContain("variant");
    expect(sinkMeta(RENDER_SINK_TYPE, { variants: true }).customParams).toEqual([
      { key: RENDER_VARIANTS_PARAM, kind: "mesh-variants", required: false },
    ]);
    expect(slotsOf({ variants: true, renderHost: "mesh" })).not.toContain("variant");
  });

  it("keeps the well-formed entries of the stored list", () => {
    expect(
      coerceGeometrySource({
        geometry: VARIANTS_GEOMETRY,
        variants: [{ mesh: "Rock", weight: 2 }, { mesh: "Chunk", weight: -1 }, { weight: 3 }, 7],
      }),
    ).toEqual({ kind: "variants", variants: [{ mesh: "Rock", weight: 2 }] });
  });

  it("reads variants on a VFX mesh's sink as the default primitive", () => {
    expect(coerceGeometrySource(VARIANTS, "mesh")).toEqual({
      kind: "primitive",
      primitive: "plane",
    });
    expect(renderGraphVariants(sinkWith(VARIANTS), "mesh")).toEqual([]);
    expect(readRenderSinkConfig(sinkWith(VARIANTS)).geometry.kind).toBe("variants");
  });

  it("keeps every row, so an index means its row, and draws the plane while none has a mesh", () => {
    const geometry = toArtifactGeometrySource(coerceGeometrySource(VARIANTS));
    expect(geometry).toEqual({
      type: "variants",
      externals: ["Rock", "", "Chunk"],
      acquire: fxAcquireVariantGeometry,
    });
    expect(artifactMeshNames(geometry)).toEqual(["Rock", "Chunk"]);
    expect(
      toArtifactGeometrySource({ kind: "variants", variants: [{ mesh: "", weight: 1 }] }),
    ).toEqual({ type: "primitive", primitive: "plane" });
  });

  it("weighs a row with no mesh 0, ends the last weighed row at exactly 1", () => {
    expect(variantThresholds(VARIANTS.variants)).toEqual([0.25, 0.25]);
    expect(
      variantThresholds([
        { mesh: "a", weight: 0.1 },
        { mesh: "b", weight: 0.2 },
        { mesh: "c", weight: 0 },
      ]),
    ).toEqual([1 / 3, 1]);
    expect(
      variantThresholds([
        { mesh: "a", weight: 0 },
        { mesh: "b", weight: 0 },
      ]),
    ).toEqual([0.5]);
  });
});

describe("serializeGraph variants", () => {
  it("feeds the variant slot from a pick by the weights", () => {
    const graph = sinkWith(VARIANTS);
    const snapshot = serializeGraph(graph, undefined, renderGraphVariants(graph));
    expect(snapshot.nodes["variant:pick"]).toEqual({
      type: "variant-pick",
      params: { thresholds: [0.25, 0.25] },
    });
    expect(snapshot.outputBindings).toContainEqual({
      slot: "variant",
      from: { nodeId: "variant:pick", socketKey: "out" },
    });
  });

  it("routes a wired slot through the pick, which rounds and clamps it", () => {
    const graph = sinkWith(VARIANTS, "index");
    const snapshot = serializeGraph(graph, undefined, renderGraphVariants(graph));
    expect(snapshot.connections).toContainEqual({
      from: { nodeId: "index", socketKey: "out" },
      to: { nodeId: "variant:pick", socketKey: "index" },
    });
    expect(snapshot.outputBindings.filter((binding) => binding.slot === "variant")).toHaveLength(1);
  });

  it("drops a variant wire when the graph draws no variants", () => {
    const snapshot = serializeGraph(sinkWith(VARIANTS, "index"));
    expect(snapshot.nodes["variant:pick"]).toBeUndefined();
    expect(snapshot.outputBindings.some((binding) => binding.slot === "variant")).toBe(false);
  });
});
