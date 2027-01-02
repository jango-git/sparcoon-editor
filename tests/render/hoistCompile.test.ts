import { fxGraphVaryingAllowance, fxPackedShape, packedVectors } from "sparcoon/editor";
import { describe, expect, it } from "vitest";

import type { FXGraph } from "../../src/engine/core/FXGraph";
import { glslHelperSource } from "../../src/engine/core/ir/FXHelpers.Internal";
import type { FXCompiledShader } from "../../src/engine/render/compiler/FXCompiledShader";
import { FXCompilerBaseline } from "../../src/engine/render/compiler/FXCompilerBaseline";
import { FXCompilerStandard } from "../../src/engine/render/compiler/FXCompilerStandard";
import type { FXRenderNode } from "../../src/engine/render/FXRenderNode";
import {
  FX_MESH_TARGET,
  FX_PARTICLE_TARGET,
  FX_TRAIL_TARGET,
} from "../../src/engine/render/target/FXParticleRenderTarget";
import { drawUniformNames, GLSL_NAME, readsName } from "../helpers/glslNames";
import { bind, edge, graphOf } from "../helpers/graphBuild";
import { fullRenderRegistry } from "../helpers/stdRegistry";

/**
 * The compiler computes a fragment-stage value that is the same at every fragment of a particle
 * once per vertex instead, carrying the result across - as far as the tier's varyings allow.
 */

const reg = fullRenderRegistry();
const standard = new FXCompilerStandard();
const baseline = new FXCompilerBaseline();

/** The curve's value: a line from a half to one. */
const CURVE = new RegExp(String.raw`float ${GLSL_NAME} = \(0\.5 \+ \(0\.5 \* clamp\(`);

const vertexOf = (shader: FXCompiledShader): string => shader.color.vertex.body.join("\n");
const fragmentOf = (shader: FXCompiledShader): string => shader.color.fragment.body.join("\n");

/** Alpha = a curve over `source` (life ratio by default) times the uv's length; white rgb. */
function fadeGraph(source: "life-ratio" | "time" = "life-ratio"): FXGraph<FXRenderNode> {
  return graphOf(
    {
      clock: reg.create(source),
      curve: reg.create("ramp", {
        curve: {
          points: [
            { position: 0, value: 0.5 },
            { position: 1, value: 1 },
          ],
        },
      }),
      uv: reg.create("uv"),
      radius: reg.create("length"),
      alpha: reg.create("binary-op", { op: "multiply" }),
      color: reg.create("combine-color"),
    },
    [
      edge("clock", "out", "curve", "t"),
      edge("uv", "uv", "radius", "v"),
      edge("curve", "out", "alpha", "a"),
      edge("radius", "out", "alpha", "b"),
      edge("alpha", "out", "color", "alpha"),
    ],
    [bind("albedo", "color", "color")],
  );
}

describe("per-vertex hoist of per-particle fragment values", () => {
  it("computes a curve over the life ratio per vertex, carried flat on Standard", () => {
    const shader = standard.compile(fadeGraph(), FX_PARTICLE_TARGET);
    expect(vertexOf(shader)).toMatch(CURVE);
    expect(vertexOf(shader)).toContain("PARTICLE_AGE");
    // The fragment reads the curve's value, not the particle's age, and still does the uv part.
    expect(fragmentOf(shader)).not.toContain("PARTICLE_AGE");
    expect(fragmentOf(shader)).not.toMatch(CURVE);
    expect(fragmentOf(shader)).toContain("length(");
    expect(shader.color.fragment.targetReads).not.toContain("PARTICLE_AGE");
    expect(shader.color.varyings.map((varying) => varying.interpolation)).toEqual(["flat"]);
  });

  it("marks it flat on Baseline too: the runtime qualifies it where the GLSL can", () => {
    const shader = baseline.compile(fadeGraph(), FX_PARTICLE_TARGET);
    expect(vertexOf(shader)).toMatch(CURVE);
    expect(shader.color.varyings.map((varying) => varying.interpolation)).toEqual(["flat"]);
  });

  it("keeps a trail's per-point values in the fragment: they change along the ribbon", () => {
    const shader = standard.compile(fadeGraph(), FX_TRAIL_TARGET);
    expect(fragmentOf(shader)).toMatch(CURVE);
    expect(fragmentOf(shader)).toContain("PARTICLE_AGE");
    expect(shader.color.varyings).toEqual([]);
  });

  it("computes a mesh's clock-driven value once per tick on the CPU, not per vertex", () => {
    const shader = standard.compile(fadeGraph("time"), FX_MESH_TARGET);
    expect(shader.draw?.statements.join("\n")).toContain("inputs.time");
    expect(vertexOf(shader)).not.toMatch(CURVE);
    expect(drawUniformNames(shader).some((name) => readsName(fragmentOf(shader), name))).toBe(true);
    expect(fragmentOf(shader)).not.toContain("u_time");
  });

  it("moves a flipbook's cell with its helper, and keeps the texture fetch per fragment", () => {
    const graph = graphOf(
      {
        life: reg.create("life-ratio"),
        sheet: reg.create("animated-texture", { columns: 4, rows: 4 }),
        sprite: reg.create("texture", { name: "sheet" }),
      },
      [edge("life", "out", "sheet", "lifetimeRatio"), edge("sheet", "uvFrame", "sprite", "uv")],
      [bind("albedo", "sprite", "color")],
    );
    const shader = standard.compile(graph, FX_PARTICLE_TARGET);
    expect(vertexOf(shader)).toContain("fxAnimatedFrameOnce(");
    expect(shader.color.vertex.helpers.map(glslHelperSource).join("\n")).toContain(
      "vec3 fxAnimatedFrameOnce(",
    );
    expect(fragmentOf(shader)).toContain("fxSample_u_param_sheet(");
    expect(fragmentOf(shader)).toContain("p_uv / vec2(4.0, 4.0)");
    expect(fragmentOf(shader)).not.toContain("floor(");
    expect(fragmentOf(shader)).not.toContain("fxAnimatedFrameOnce(");
  });

  it("never carries more than the tier leaves a graph", () => {
    // Carrying all eight colors would take eight vec4 rows, past Baseline's allowance, so the
    // cheapest stay per fragment.
    const graph = eightColors();
    const none = { normal: false, tangent: false, position: false };
    for (const [compiler, tier] of [
      [baseline, "baseline"],
      [standard, "standard"],
    ] as const) {
      const shader = compiler.compile(graph, FX_PARTICLE_TARGET);
      expect(rowsOf(shader)).toBeLessThanOrEqual(fxGraphVaryingAllowance(tier, none, []));
      expect(shader.color.varyings.length).toBeGreaterThan(0);
    }
  });

  it("reserves no lighting for an unlit graph: it carries past the lit allowance", () => {
    const shader = baseline.compile(eightColors(), FX_PARTICLE_TARGET);
    const none = { normal: false, tangent: false, position: false };
    expect(shader.capabilities.lightingIntrinsics).toEqual([]);
    expect(rowsOf(shader)).toBeGreaterThan(
      fxGraphVaryingAllowance("baseline", none, ["fxLambertShade"]),
    );
  });
});

/** The varying rows `shader` carries, by the runtime's packing rule. */
function rowsOf(shader: FXCompiledShader): number {
  return packedVectors(
    shader.color.varyings.map((varying) => fxPackedShape(varying.type.glslTypeName)),
  );
}

/** Eight per-particle colors (ramps over the life ratio), each modulated per fragment, summed. */
function eightColors(): FXGraph<FXRenderNode> {
  const nodes: Record<string, FXRenderNode> = {
    life: reg.create("life-ratio"),
    uv: reg.create("uv"),
    radius: reg.create("length"),
  };
  const edges = [edge("uv", "uv", "radius", "v")];
  let previous = "";
  for (let index = 0; index < 8; index++) {
    nodes[`ramp${String(index)}`] = reg.create("color-ramp");
    nodes[`mod${String(index)}`] = reg.create("binary-op", { op: "multiply" });
    edges.push(
      edge("life", "out", `ramp${String(index)}`, "t"),
      edge(`ramp${String(index)}`, "color", `mod${String(index)}`, "a"),
      edge("radius", "out", `mod${String(index)}`, "b"),
    );
    if (previous !== "") {
      nodes[`sum${String(index)}`] = reg.create("binary-op", { op: "add" });
      edges.push(
        edge(previous, "out", `sum${String(index)}`, "a"),
        edge(`mod${String(index)}`, "out", `sum${String(index)}`, "b"),
      );
      previous = `sum${String(index)}`;
    } else {
      previous = `mod${String(index)}`;
    }
  }
  return graphOf(nodes, edges, [bind("albedo", previous, "out")]);
}
