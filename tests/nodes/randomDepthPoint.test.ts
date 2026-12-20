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

/** The GPU program's vertex source of `graph`. */
function gpuSource(graph: FXGraph<FXBehaviorNode>): string {
  const program = compileBehaviorBundle(
    graph,
    particleBehaviorTargetsFor(graph, true),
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

  it("reads no normal on screen density without the normal filter", () => {
    const source = gpuSource(scattering({ density: "screen", tries: "8" }));
    expect(source).toMatch(/= fxSceneDepthPick\([^;]*, 8\.0\);/);
    expect(source).not.toContain("fxSceneDepthPickFiltered(");
    expect(source).not.toContain("fxSceneDepthReferenceArea(");
  });

  it("filters by the normal without an area reference on screen density", () => {
    const source = gpuSource(scattering({ density: "screen", normalFilter: true }));
    expect(source).toMatch(/= fxSceneDepthPickFiltered\([^;]*, 0\.0, 4\.0\);/);
    expect(source).not.toContain("fxSceneDepthReferenceArea(");
  });

  it("weighs by the texel area on surface density", () => {
    const source = gpuSource(scattering());
    expect(source).toMatch(/= fxSceneDepthPickFiltered\([^;]*fxSceneDepthReferenceArea\(/);
    expect(source).toContain("-2.0");
  });

  it("warns when its emitter is not simulated on the GPU", () => {
    expect(
      cpuSceneDepthWarnings(scattering(), false).map((warning) => [warning.code, warning.nodeId]),
    ).toEqual([["scene-depth-on-cpu", "depth"]]);
  });
});
