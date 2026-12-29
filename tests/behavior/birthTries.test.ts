import { FX_AGE, FX_CORE_LIFECYCLE, FX_CORE_LIFECYCLE_STRIDE, FX_LIFETIME } from "sparcoon";
import { describe, expect, it } from "vitest";

import type { FXBehaviorNode } from "../../src/engine/behavior/FXBehaviorNode";
import { FXBehaviorPhase } from "../../src/engine/behavior/FXBehaviorPhase";
import type { FXCompiledKernel } from "../../src/engine/behavior/FXCompiledKernel";
import {
  assembleTransformFeedbackProgram,
  fusedVertexSource,
} from "../../src/engine/behavior/FXKernelBuildStandard.Internal";
import { FX_KILL_SLOT } from "../../src/engine/behavior/FXKernelLifecycle.Internal";
import { validateKernelTarget } from "../../src/engine/behavior/FXKernelTargetValidation.Internal";
import { compileBehavior } from "../../src/engine/behavior/FXParticleBehaviorKernel.Internal";
import { compileBehaviorStandard } from "../../src/engine/behavior/FXParticleBehaviorKernelStandard.Internal";
import {
  buildParticleBehaviorTargets,
  type FXKernelTarget,
  particleBehaviorTargetsFor,
} from "../../src/engine/behavior/FXParticleBehaviorTarget";
import { FX_STORED_SEED } from "../../src/engine/core/emitterSimulation";
import type { FXConnection, FXOutputBinding } from "../../src/engine/core/FXGraph";
import type { FXGraph } from "../../src/engine/core/FXGraph";
import { FX_VALUE_TYPES } from "../../src/engine/core/socket/FXValueType";
import { attributeSlot, storeAttr } from "../helpers/attr";
import { bind, edge, fieldUpdateKernel, graphOf, runKernel } from "../helpers/graphBuild";
import type { FieldBuffers } from "../helpers/slots";
import { fullBehaviorRegistry } from "../helpers/stdRegistry";

const FLOAT = FX_VALUE_TYPES.float;
const COUNT = 8192;
/** Four standard deviations of a share of {@link COUNT} births, at most. */
const TOLERANCE = 4 * Math.sqrt(0.25 / COUNT);

const registry = fullBehaviorRegistry();

/** Births of a one second life, `nodes` and `bindings` added to it. */
function births(
  nodes: Readonly<Record<string, FXBehaviorNode>>,
  connections: readonly FXConnection[],
  bindings: readonly FXOutputBinding[],
): FXGraph<FXBehaviorNode> {
  return graphOf({ life: registry.create("lifetime", { min: 1, max: 1 }), ...nodes }, connections, [
    bind("lifetime", "life", "value", "spawn"),
    ...bindings,
  ]);
}

/** Half of the draws are rejected, and x keeps the draw the Kill read. */
function halfRejected(): FXGraph<FXBehaviorNode> {
  return births(
    { draw: registry.create("hash", { type: "float", phase: "spawn", salt: 3 }) },
    [],
    [bind(FX_KILL_SLOT, "draw", "out", "spawn"), bind("positionX", "draw", "out", "spawn")],
  );
}

function targetsOf(
  graph: FXGraph<FXBehaviorNode>,
  birthTries: number,
): ReturnType<typeof particleBehaviorTargetsFor> {
  return particleBehaviorTargetsFor(graph, false, undefined, { birthTries });
}

function compile(graph: FXGraph<FXBehaviorNode>, tries: number): FXCompiledKernel {
  return compileBehavior(graph, targetsOf(graph, tries));
}

/** {@link COUNT} particles just born, each in up to `tries` tries. */
function born(graph: FXGraph<FXBehaviorNode>, tries: number): FieldBuffers {
  return runKernel(graph, {
    phase: "spawn",
    targets: targetsOf(graph, tries),
    count: COUNT,
    seed: 7,
  });
}

/** The particles that live after their birth. */
function living(fields: FieldBuffers): number[] {
  const lifecycle = fields[FX_CORE_LIFECYCLE];
  return Array.from({ length: COUNT }, (_, particle) => particle).filter((particle) => {
    const base = particle * FX_CORE_LIFECYCLE_STRIDE;
    return lifecycle[base + FX_AGE] < lifecycle[base + FX_LIFETIME];
  });
}

function spawnCode(graph: FXGraph<FXBehaviorNode>, tries: number): string {
  return compile(graph, tries).spawn!.body.join("\n");
}

function loopCode(code: string): string {
  return code.slice(code.indexOf("for ("), code.indexOf("\n}"));
}

describe("the tries of a birth", () => {
  it.each([
    [1, 0.5],
    [2, 0.75],
    [4, 0.9375],
  ])("with %i, let a birth live that any of them would", (tries, share) => {
    const fields = born(halfRejected(), tries);
    const alive = living(fields);
    expect(Math.abs(alive.length / COUNT - share)).toBeLessThan(TOLERANCE);
    expect(Math.max(...alive.map((particle) => fields["position"][particle * 3]))).toBeLessThan(
      0.5 + 1e-6,
    );
  });

  it("spread what they accept evenly", () => {
    const fields = born(halfRejected(), 8);
    const alive = living(fields);
    const lower = alive.filter((particle) => fields["position"][particle * 3] < 0.25);
    expect(Math.abs(lower.length / alive.length - 0.5)).toBeLessThan(TOLERANCE);
  });

  it("draw a random without a seed anew too", () => {
    const graph = births(
      { draw: registry.create("random") },
      [],
      [bind(FX_KILL_SLOT, "draw", "out", "spawn")],
    );
    const alive = living(born(graph, 4));
    expect(Math.abs(alive.length / COUNT - 0.9375)).toBeLessThan(TOLERANCE);
  });

  it("repeat from run to run", () => {
    const positions = (): number[] => [...born(halfRejected(), 4)["position"]];
    expect(positions()).toEqual(positions());
  });

  it("leave the update the seed the birth was drawn with", () => {
    const graph = births(
      {
        draw: registry.create("hash", { type: "float", phase: "spawn", salt: 3 }),
        later: registry.create("hash", { type: "float", phase: "update", salt: 3 }),
        store: storeAttr("later", FLOAT, FXBehaviorPhase.UPDATE),
      },
      [edge("later", "out", "store", "value")],
      [
        bind(FX_KILL_SLOT, "draw", "out", "spawn"),
        bind("positionX", "draw", "out", "spawn"),
        bind(attributeSlot("later"), "store", "value", "update"),
      ],
    );
    const compiled = compile(graph, 4);
    const fields = born(graph, 4);
    fieldUpdateKernel(compiled)(fields, COUNT, 0.01, compiled.update.bindings);
    for (const particle of living(fields)) {
      expect(fields["later"][particle]).toBe(fields["position"][particle * 3]);
    }
  });

  it("keep what is seeded by the particle's id", () => {
    const graph = births(
      {
        particle: registry.create("builtin-attribute", { phase: "spawn" }),
        draw: registry.create("hash", { type: "float", phase: "spawn", salt: 3 }),
        thinning: registry.create("hash", { type: "float", phase: "spawn", salt: 5 }),
        either: registry.create("binary-op", { type: "float", op: "max", phase: "spawn" }),
      },
      [
        edge("particle", "id", "thinning", "seed"),
        edge("draw", "out", "either", "a"),
        edge("thinning", "out", "either", "b"),
      ],
      [bind(FX_KILL_SLOT, "either", "out", "spawn")],
    );
    const alive = living(born(graph, 16));
    expect(Math.abs(alive.length / COUNT - 0.5)).toBeLessThan(TOLERANCE);
    // The thinning alone rejects every try, so it ends them.
    const loop = loopCode(spawnCode(graph, 16));
    expect(loop.match(/fxSeedHash1/g)).toHaveLength(1);
    expect(loop).toMatch(/if \(!\(.* > 0\.5\) \|\| .* > 0\.5\) break;/);
  });

  it("compute only what the Kill reads in every try", () => {
    const graph = births(
      {
        draw: registry.create("hash", { type: "float", phase: "spawn", salt: 3 }),
        aside: registry.create("hash", { type: "float", phase: "spawn", salt: 9 }),
      },
      [],
      [bind(FX_KILL_SLOT, "draw", "out", "spawn"), bind("positionX", "aside", "out", "spawn")],
    );
    const code = spawnCode(graph, 4);
    expect(code.match(/fxSeedHash1/g)).toHaveLength(2);
    expect(loopCode(code).match(/fxSeedHash1/g)).toHaveLength(1);
    const once = compile(graph, 1).spawn!.operations.particle;
    const four = compile(graph, 4).spawn!.operations.particle;
    expect(four).toBeGreaterThan(once);
    expect(four).toBeLessThan(once * 4);
  });

  it("are one where the Kill reads nothing random, and say so", () => {
    const graph = births(
      { kill: registry.create("constant", { type: "float", value: 1 }) },
      [],
      [bind(FX_KILL_SLOT, "kill", "out", "spawn")],
    );
    const spawn = compile(graph, 8).spawn;
    expect(spawn?.unchangingTries).toBe(true);
    expect(spawn?.body.join("\n")).not.toContain("for (");
    expect(compile(halfRejected(), 8).spawn?.unchangingTries).toBeUndefined();
    expect(compile(halfRejected(), 1).spawn?.unchangingTries).toBeUndefined();
  });

  it("leave a target of one try as it was", () => {
    const graph = halfRejected();
    const code = spawnCode(graph, 1);
    expect(code).not.toContain("for (");
    expect(code).not.toContain(FX_STORED_SEED.name);
    expect(compile(graph, 1).update.buffers).toEqual(
      compileBehavior(graph, particleBehaviorTargetsFor(graph)).update.buffers,
    );
  });

  it("run in the GPU program's birth, the seed written with the particle", () => {
    const graph = halfRejected();
    const program = assembleTransformFeedbackProgram(
      compileBehaviorStandard(
        graph,
        particleBehaviorTargetsFor(graph, true, undefined, { birthTries: 4 }),
      ),
    );
    const source = fusedVertexSource(program);
    expect(source).toMatch(/for \(int fx_try = 0; fx_try < 4; fx_try\+\+\) \{/);
    expect(source).toMatch(
      /fx_newborn_seed_ = float\(\(int\(.*\) \+ fx_try \* 332640\) % 16777216\);/,
    );
    expect(source).toMatch(/out_seed_ = .*fx_newborn_seed_/);
  });
});

describe("a kernel target of several tries", () => {
  const codes = (target: FXKernelTarget, phase: "spawn" | "update"): string[] =>
    validateKernelTarget(target, phase).map((error) => error.code);
  const { spawn, update } = buildParticleBehaviorTargets([], false, [], { birthTries: 4 });

  it("is valid as the particle targets build it", () => {
    expect(codes(spawn, "spawn")).toEqual([]);
    expect(codes(update, "update")).toEqual([]);
  });

  it.each<[string, FXKernelTarget, "spawn" | "update"]>([
    ["no whole number of them", { ...spawn, tries: 2.5 }, "spawn"],
    ["none of them", { ...spawn, tries: 0 }, "spawn"],
    ["them in an update", { ...update, tries: 4 }, "update"],
    ["no seed to redraw", { ...buildParticleBehaviorTargets().spawn, tries: 4 }, "spawn"],
    [
      "no kill slot",
      Object.fromEntries(
        Object.entries(spawn).filter(([key]) => key !== "killSlot"),
      ) as unknown as FXKernelTarget,
      "spawn",
    ],
  ])("is refused with %s", (_label, target, phase) => {
    expect(codes(target, phase)).toEqual(["bad-target-tries"]);
  });
});
