import { describe, expect, it } from "vitest";

import { cpuSceneDepthWarnings } from "../../src/domain/sceneDepthChecks";
import type { FXBehaviorNode } from "../../src/engine/behavior/FXBehaviorNode";
import { FXBehaviorPhase } from "../../src/engine/behavior/FXBehaviorPhase";
import { compileBehaviorBundle } from "../../src/engine/behavior/FXCompiledBehaviorBundle";
import { fusedVertexSource } from "../../src/engine/behavior/FXKernelBuildStandard.Internal";
import { FX_KILL_SLOT } from "../../src/engine/behavior/FXKernelLifecycle.Internal";
import { particleBehaviorTargetsFor } from "../../src/engine/behavior/FXParticleBehaviorTarget";
import type { FXGraph } from "../../src/engine/core/FXGraph";
import { FX_VALUE_TYPES } from "../../src/engine/core/socket/FXValueType";
import { attributeSlot, storeAttr } from "../helpers/attr";
import { bind, edge, graphOf, runKernel } from "../helpers/graphBuild";
import { fullBehaviorRegistry } from "../helpers/stdRegistry";

const reg = fullBehaviorRegistry();

/** Births at a Random Depth Point, killed where it misses, its normal stored. */
function scattering(params: Record<string, unknown> = {}): FXGraph<FXBehaviorNode> {
  return graphOf(
    {
      depth: reg.create("random-depth-point", params),
      life: reg.create("lifetime", { min: 1, max: 1 }),
      n: storeAttr("n", FX_VALUE_TYPES.vec3, FXBehaviorPhase.SPAWN),
    },
    [edge("depth", "normal", "n", "value")],
    [
      bind("position", "depth", "position", "spawn"),
      bind("lifetime", "life", "value", "spawn"),
      bind(FX_KILL_SLOT, "depth", "missed", "spawn"),
      bind(attributeSlot("n"), "n", "value", "spawn"),
    ],
  );
}

/** The GPU program's vertex source of `graph`, its births taking up to `birthTries` tries. */
function gpuSource(graph: FXGraph<FXBehaviorNode>, birthTries = 1): string {
  const program = compileBehaviorBundle(
    graph,
    particleBehaviorTargetsFor(graph, true, undefined, { birthTries }),
  ).standardProgram;
  expect(program?.sceneDepth).toBe(true);
  return program === undefined ? "" : fusedVertexSource(program);
}

describe("random-depth-point", () => {
  it("misses in the CPU simulation, so the birth dies", () => {
    const lifecycle = runKernel(scattering(), {
      phase: "spawn",
      state: { lifecycle: [0, 0, 0] },
    })["lifecycle"];
    expect(lifecycle[0]).toBe(1);
    expect(lifecycle[1]).toBe(1);
    expect(
      runKernel(scattering({ density: "screen" }), {
        phase: "spawn",
        state: { lifecycle: [0, 0, 0] },
      })["lifecycle"][0],
    ).toBe(1);
  });

  it("reads no normal on screen density until something asks for it", () => {
    const graph = graphOf(
      {
        depth: reg.create("random-depth-point", { density: "screen" }),
        life: reg.create("lifetime", { min: 1, max: 1 }),
      },
      [],
      [
        bind("position", "depth", "position", "spawn"),
        bind("lifetime", "life", "value", "spawn"),
        bind(FX_KILL_SLOT, "depth", "missed", "spawn"),
      ],
    );
    const source = gpuSource(graph);
    expect(source).toMatch(/= fxSeedHash2\(/);
    expect(source).not.toMatch(/: fxSceneDepthNormal\(/);
    expect(source).not.toContain("fxSceneDepthReferenceArea(");
    expect(gpuSource(scattering({ density: "screen" }))).toMatch(/: fxSceneDepthNormal\(/);
  });

  it("reads no normal where the depth shows no surface", () => {
    for (const density of ["surface", "screen"]) {
      expect(gpuSource(scattering({ density }))).toMatch(
        /= \(.*>= 1\.0.*\? vec4\(0\.0, 0\.0, 0\.0, 0\.0\) : fxSceneDepthNormal\(/,
      );
    }
  });

  it("weighs by the texel area on surface density", () => {
    const source = gpuSource(scattering());
    expect(source).toMatch(/= fxSeedHash3\(/);
    expect(source).toMatch(/= fxSceneDepthReferenceArea\(/);
  });

  it("draws its point anew in every try, and a normal the Kill does not read once after them", () => {
    const source = gpuSource(scattering({ density: "screen" }), 8);
    const start = source.indexOf("for (int fx_try");
    const loop = source.slice(start, source.indexOf("break;", start));
    expect(loop).toContain("fxSeedHash2(");
    expect(loop).toContain("fxSceneDepthAt(");
    expect(loop).not.toContain("fxSceneDepthNormal(");
    expect(source.indexOf(": fxSceneDepthNormal(")).toBeGreaterThan(start);
  });

  it("warns when its emitter is not simulated on the GPU", () => {
    expect(
      cpuSceneDepthWarnings(scattering(), false).map((warning) => [warning.code, warning.nodeId]),
    ).toEqual([["scene-depth-on-cpu", "depth"]]);
  });
});
