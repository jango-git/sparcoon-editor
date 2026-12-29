import {
  FX_PARTICLE_ID_RANGE,
  FX_TRANSFORM_FEEDBACK_BIRTH_AGE_COUNT_UNIFORM,
  FX_TRANSFORM_FEEDBACK_BIRTH_AGES_UNIFORM,
  FX_TRANSFORM_FEEDBACK_CAPACITY_UNIFORM,
  FX_TRANSFORM_FEEDBACK_SPAWN_ID_BASE_UNIFORM,
  FX_TRANSFORM_FEEDBACK_SPAWN_RANGE_COUNT_UNIFORM,
  FX_TRANSFORM_FEEDBACK_SPAWN_RANGE_START_UNIFORM,
} from "sparcoon";
import { packingOrder } from "sparcoon/editor";
import { describe, expect, it } from "vitest";

import type { FXBehaviorNode } from "../../src/engine/behavior/FXBehaviorNode";
import { FXBehaviorPhase } from "../../src/engine/behavior/FXBehaviorPhase";
import {
  assembleTransformFeedbackProgram,
  fusedVertexSource,
} from "../../src/engine/behavior/FXKernelBuildStandard.Internal";
import type { FXCompiledPhaseStandard } from "../../src/engine/behavior/FXParticleBehaviorKernelStandard.Internal";
import { compileBehaviorStandard } from "../../src/engine/behavior/FXParticleBehaviorKernelStandard.Internal";
import { buildParticleBehaviorTargets } from "../../src/engine/behavior/FXParticleBehaviorTarget";
import { FXGraph } from "../../src/engine/core/FXGraph";
import { FXNodeRegistry } from "../../src/engine/core/live/FXNodeRegistry";
import type { FXAttributeRequest } from "../../src/engine/core/socket/FXAttribute";
import { type FXValueTypeId, resolveValueType } from "../../src/engine/core/socket/FXValueType";
import { gpuKernelArtifactBody } from "../../src/engine/emit/artifactLiterals";
import { assembleGpuKernelArtifact } from "../../src/engine/emit/assembleArtifacts";
import { registerStandardBehaviorNodes } from "../../src/engine/nodes-std/index";

// Fuses a graph that exercises both host-owned rules the assembler must inject (spawn zero-
// defaults every buffer before the graph's own writes; update passes every buffer through
// unchanged before the graph's writes, except age, which always advances) - verified against the
// JS backend's own known-correct semantics (FXEmitter.tick()'s age loop, FXInstancedParticle.
// createInstances's zero-fill), not just "does this look like GLSL".

function registry(): FXNodeRegistry<FXBehaviorNode> {
  const r = new FXNodeRegistry<FXBehaviorNode>();
  registerStandardBehaviorNodes(r);
  return r;
}

function compileMotionGraph(attributes: readonly FXAttributeRequest[] = []) {
  const r = registry();
  const graph = new FXGraph<FXBehaviorNode>();
  graph.ingest({
    nodes: new Map([
      ["box", r.create("random-box-point", { size: [2, 2, 2], center: [0, 0, 0] })],
      ["life", r.create("lifetime", { min: 1, max: 2 })],
      ["gravity", r.create("gravity", { acceleration: [0, -9.81, 0] })],
      ["integrate", r.create("integrate-motion", {})],
    ]),
    connections: [
      {
        from: { nodeId: "gravity", socketKey: "velocity" },
        to: { nodeId: "integrate", socketKey: "velocity" },
      },
    ],
    outputBindings: [
      {
        slot: "position",
        from: { nodeId: "box", socketKey: "position" },
        phase: FXBehaviorPhase.SPAWN,
      },
      {
        slot: "lifetime",
        from: { nodeId: "life", socketKey: "value" },
        phase: FXBehaviorPhase.SPAWN,
      },
      {
        slot: "position",
        from: { nodeId: "integrate", socketKey: "position" },
        phase: FXBehaviorPhase.UPDATE,
      },
    ],
  });
  const compiled = compileBehaviorStandard(graph, buildParticleBehaviorTargets(attributes));
  return assembleTransformFeedbackProgram(compiled);
}

describe("fused transform-feedback program assembly", () => {
  it("declares one in/out attribute pair per state buffer, and the matching varying list", () => {
    const program = compileMotionGraph();
    expect(fusedVertexSource(program)).toContain("in vec3 in_position;");
    expect(fusedVertexSource(program)).toContain("in vec3 in_lifecycle;");
    expect(fusedVertexSource(program)).toContain("out vec3 out_position;");
    expect(fusedVertexSource(program)).toContain("out vec3 out_lifecycle;");
    // Two vec3s of a packing bin each, by name (see the slot-order test below).
    expect(program.transformFeedbackVaryings).toEqual(["out_lifecycle", "out_position"]);
    expect(program.buffers.map((b) => b.name)).toEqual(["lifecycle", "position"]);
  });

  it("lays the slot out in the runtime's packing order, and every index follows it", () => {
    const attribute = (name: string, type: FXValueTypeId): FXAttributeRequest => ({
      name,
      type: resolveValueType(type),
    });
    // Declared in an order that packs badly when laid out as given (every field a view of its own).
    const attributes = [
      attribute("alpha", "float"),
      attribute("offset", "vec2"),
      attribute("tint", "vec3"),
      attribute("uv2", "vec2"),
      attribute("velocity", "vec3"),
    ];
    const program = compileMotionGraph(attributes);
    const expected = program.buffers.map((buffer) => buffer.name);
    // Every declared attribute plus the two builtin buffers gets a field.
    expect([...expected].sort()).toEqual([
      "alpha",
      "lifecycle",
      "offset",
      "position",
      "tint",
      "uv2",
      "velocity",
    ]);
    // The runtime's own order, not a copy of it: the same as packingOrder over the same set.
    expect(
      packingOrder(
        program.buffers.map((buffer) => ({ name: buffer.name, components: buffer.stride })),
      ).map((field) => field.name),
    ).toEqual(expected);
    // Set-based: declaring the attributes in another order changes nothing.
    expect(compileMotionGraph([...attributes].reverse()).buffers).toEqual(program.buffers);
    // Input locations, varyings and the artifact all follow the one list.
    expected.forEach((name, index) => {
      expect(fusedVertexSource(program)).toMatch(
        new RegExp(`layout\\(location = ${String(index)}\\) in \\w+ in_${name};`),
      );
    });
    expect(program.transformFeedbackVaryings).toEqual(expected.map((name) => `out_${name}`));
    expect(assembleGpuKernelArtifact(program).buffers.map((buffer) => buffer.name)).toEqual(
      expected,
    );
    expect(gpuKernelArtifactBody(program)).toContain(
      `buffers: ${JSON.stringify(program.buffers)},`,
    );
  });

  it("zero-defaults every buffer in the spawn branch before the graph's own writes", () => {
    const program = compileMotionGraph();
    const [birthBranch] = fusedVertexSource(program).split("} else {");
    expect(birthBranch).toContain("out_position = vec3(0.0);");
    expect(birthBranch).toContain("out_lifecycle = vec3(0.0);");
    // The graph writes land after the default, so they win (textual order = assignment order).
    expect(birthBranch.indexOf("out_position = vec3(0.0);")).toBeLessThan(
      birthBranch.indexOf("out_position.x ="),
    );
  });

  it("assigns id from the running spawn-count uniform in the spawn branch - host-owned, no graph write slot exists for it", () => {
    const program = compileMotionGraph();
    const [birthBranch] = fusedVertexSource(program).split("} else {");
    expect(birthBranch).toContain(
      `fx_newborn_lifecycle[2] = float((${FX_TRANSFORM_FEEDBACK_SPAWN_ID_BASE_UNIFORM} + fx_relativeIndex) % ${String(FX_PARTICLE_ID_RANGE)});`,
    );
    expect(birthBranch).toContain("out_lifecycle.z = fx_newborn_lifecycle[2];");
    expect(fusedVertexSource(program)).toContain(
      `uniform int ${FX_TRANSFORM_FEEDBACK_SPAWN_ID_BASE_UNIFORM};`,
    );
  });

  it("seeds a newborn's age from the birth-age uniforms: the tail of the range was born earlier", () => {
    const program = compileMotionGraph();
    const [birthBranch] = fusedVertexSource(program).split("} else {");
    expect(fusedVertexSource(program)).toContain(
      `uniform int ${FX_TRANSFORM_FEEDBACK_BIRTH_AGE_COUNT_UNIFORM};`,
    );
    expect(fusedVertexSource(program)).toContain(
      `uniform vec2 ${FX_TRANSFORM_FEEDBACK_BIRTH_AGES_UNIFORM};`,
    );
    expect(birthBranch).toContain(
      `int fx_birthAgeIndex = fx_relativeIndex - (${FX_TRANSFORM_FEEDBACK_SPAWN_RANGE_COUNT_UNIFORM} - ${FX_TRANSFORM_FEEDBACK_BIRTH_AGE_COUNT_UNIFORM});`,
    );
    expect(birthBranch).toContain("out_lifecycle.x = fx_birthAge;");
  });

  it("spawns a world-matrix read from the emitter as it stood at the particle's birth", () => {
    const r = registry();
    const graph = new FXGraph<FXBehaviorNode>();
    graph.ingest({
      nodes: new Map([
        ["m", r.create("world-matrix", {})],
        ["tp", r.create("transform-point", { p: [1, 2, 3] })],
      ]),
      connections: [
        { from: { nodeId: "m", socketKey: "out" }, to: { nodeId: "tp", socketKey: "m" } },
      ],
      outputBindings: [
        {
          slot: "position",
          from: { nodeId: "tp", socketKey: "out" },
          phase: FXBehaviorPhase.SPAWN,
        },
      ],
    });
    const compiled = compileBehaviorStandard(graph, buildParticleBehaviorTargets([]));
    // Per particle: nothing of it is the pass's, so nothing goes to the draw stage.
    expect(compiled.spawn?.draw).toBeUndefined();
    const [birthBranch] = fusedVertexSource(assembleTransformFeedbackProgram(compiled)).split(
      "} else {",
    );
    expect(birthBranch).toContain(
      "fx_birthModelMatrix[3].xyz -= u_fxObjectVelocity * fx_birthAge;",
    );
    // The graph's read is that matrix.
    expect(birthBranch).toMatch(/mat4 \w+ = fx_birthModelMatrix;/);
  });

  it("passes every buffer through unchanged in the update branch, except age", () => {
    const program = compileMotionGraph();
    const [, updateBranch] = fusedVertexSource(program).split("} else {");
    expect(updateBranch).toContain("out_position = in_position;");
    expect(updateBranch).toContain("out_lifecycle = in_lifecycle;");
    // Age always advances by dt, unconditionally - the GLSL analog of FXEmitter.tick()'s host-
    // owned age loop, which the graph has no write slot to override (lifetime has no update-phase
    // write slot at all, so its default pass-through is never overwritten - untested here directly
    // since nothing in this fixture writes it, matching the real target shape).
    expect(updateBranch).toContain(`out_lifecycle.x = in_lifecycle.x + u_fxDt;`);
  });

  it("passes a dead slot through untouched, ahead of the update branch, so the update never runs on it", () => {
    const program = compileMotionGraph();
    const [beforeUpdate] = fusedVertexSource(program).split("} else {");
    const [, deadBranch] = beforeUpdate.split("} else if (in_lifecycle.x >= in_lifecycle.y) {");
    expect(deadBranch).toBeDefined();
    expect(deadBranch).toContain("out_position = in_position;");
    expect(deadBranch).toContain("out_lifecycle = in_lifecycle;");
    // Age frozen, so the slot stays dead until a birth overwrites it.
    expect(deadBranch).not.toContain("u_fxDt");
  });

  it("computes birth range from the wraparound-safe spawn-range uniforms", () => {
    const program = compileMotionGraph();
    expect(fusedVertexSource(program)).toContain(
      `(fx_particleIndex - ${FX_TRANSFORM_FEEDBACK_SPAWN_RANGE_START_UNIFORM} + ${FX_TRANSFORM_FEEDBACK_CAPACITY_UNIFORM}) % ${FX_TRANSFORM_FEEDBACK_CAPACITY_UNIFORM}`,
    );
    expect(fusedVertexSource(program)).toContain(
      `fx_relativeIndex < ${FX_TRANSFORM_FEEDBACK_SPAWN_RANGE_COUNT_UNIFORM}`,
    );
  });

  it("emits the rand helper exactly once even though only the spawn branch calls it", () => {
    const program = compileMotionGraph();
    const occurrences = fusedVertexSource(program).split("float fxNextRandom(){").length - 1;
    expect(occurrences).toBe(1);
  });

  it("produces a valid, non-empty pass-through fragment shader (required to link, never rasterized)", () => {
    const program = compileMotionGraph();
    expect(program.fragmentSource).toContain("#version 300 es");
    expect(program.fragmentSource).toContain("void main()");
  });

  it("throws for a spawn-less compiled kernel rather than assembling an incomplete program", () => {
    // buildParticleBehaviorTargets() always includes a spawn target (particle behavior always
    // has both phases) - constructing the compiled shape directly is the only way to exercise
    // the "no spawn phase at all" guard for a genuinely update-only host target.
    const emptyPhase: FXCompiledPhaseStandard = {
      helpers: [],
      uniforms: [],
      body: [],
      writes: [],
      bindings: {},
      buffers: [],
      writtenBuffers: [],
      operations: { pass: 0, particle: 0 },
    };
    expect(() =>
      assembleTransformFeedbackProgram({ update: emptyPhase, resources: {}, hash: "" }),
    ).toThrow(/requires a spawn phase/);
  });
});
