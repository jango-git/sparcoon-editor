import { describe, expect, it } from "vitest";

import type { FXBehaviorNode } from "../../src/engine/behavior/FXBehaviorNode";
import { FXBehaviorPhase } from "../../src/engine/behavior/FXBehaviorPhase";
import { assembleTransformFeedbackProgram } from "../../src/engine/behavior/FXKernelBuildStandard.Internal";
import { compileParticleBehavior } from "../../src/engine/behavior/FXParticleBehaviorKernel.Internal";
import { compileBehaviorStandard } from "../../src/engine/behavior/FXParticleBehaviorKernelStandard.Internal";
import { buildParticleBehaviorTargets } from "../../src/engine/behavior/FXParticleBehaviorTarget";
import type { FXOutputBinding } from "../../src/engine/core/FXGraph";
import { FXGraph } from "../../src/engine/core/FXGraph";
import { FX_GLSL_RENDER_COMPILERS } from "../../src/engine/render/compiler/FXRenderCompilers";
import type { FXRenderNode } from "../../src/engine/render/FXRenderNode";
import { registerManualRenderNodes } from "../../src/engine/render/nodes/FXManualRenderNodes";
import { FX_PARTICLE_TARGET } from "../../src/engine/render/target/FXParticleRenderTarget";
import { bind, edge, graphOf } from "../helpers/graphBuild";
import { behaviorRegistry, renderRegistry } from "../helpers/stdRegistry";

const render = renderRegistry();
registerManualRenderNodes(render);
const behavior = behaviorRegistry();

/** Spawn in a box for 1-2 s, then fall under `gravity` nodes summed into the velocity. */
function fallingGraph(gravityNodes: number): FXGraph<FXBehaviorNode> {
  const gravity = Array.from({ length: gravityNodes }, (_, index) => `gravity${String(index)}`);
  const spawn: FXOutputBinding[] = [
    bind("position", "box", "position", FXBehaviorPhase.SPAWN),
    bind("lifetime", "life", "value", FXBehaviorPhase.SPAWN),
  ];
  return graphOf<FXBehaviorNode>(
    {
      box: behavior.create("random-box-point", { size: [2, 2, 2], center: [0, 0, 0] }),
      life: behavior.create("lifetime", { min: 1, max: 2 }),
      sum: behavior.create("binary-op", { op: "add" }),
      integrate: behavior.create("integrate-motion", {}),
      ...Object.fromEntries(gravity.map((id) => [id, behavior.create("gravity", {})])),
    },
    [
      edge(gravity[0], "velocity", "sum", "a"),
      edge(gravity[gravity.length - 1], "velocity", "sum", "b"),
      edge("sum", "out", "integrate", "velocity"),
    ],
    [...spawn, bind("position", "integrate", "position", FXBehaviorPhase.UPDATE)],
  );
}

describe("compiled operations", () => {
  it("count a render program by stage", () => {
    for (const tier of ["baseline", "standard"] as const) {
      const graph = new FXGraph<FXRenderNode>();
      graph.ingest({
        nodes: new Map<string, FXRenderNode>([
          ["uv", render.create("uv", {})],
          ["tex", render.create("texture", { name: "sheet", wrap: "repeat" })],
        ]),
        connections: [edge("uv", "uv", "tex", "uv")],
        outputBindings: [{ slot: "albedo", from: { nodeId: "tex", socketKey: "color" } }],
      });
      const { operations } = FX_GLSL_RENDER_COMPILERS[tier].compile(graph, FX_PARTICLE_TARGET);
      expect(operations.draw, tier).toBe(0);
      expect(operations.fragment, tier).toBeGreaterThan(0);
    }
  });

  it("count a JS phase after its common subexpressions are shared", () => {
    const twice = compileParticleBehavior(fallingGraph(2));
    const once = compileParticleBehavior(fallingGraph(1));
    expect(twice.update.operations).toEqual(once.update.operations);
    expect(twice.update.operations.particle).toBeGreaterThan(0);
    expect(twice.spawn?.operations.particle).toBeGreaterThan(0);
  });

  it("keep each GPU phase's count in the fused program", () => {
    const compiled = compileBehaviorStandard(fallingGraph(1), buildParticleBehaviorTargets());
    const program = assembleTransformFeedbackProgram(compiled);
    expect(program.operations.spawn).toEqual(compiled.spawn?.operations);
    expect(program.operations.update).toEqual(compiled.update.operations);
    expect(program.operations.update.particle).toBeGreaterThan(0);
  });
});
