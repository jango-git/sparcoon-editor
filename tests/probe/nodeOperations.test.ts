import { describe, expect, it } from "vitest";

import { buildParticleBehaviorTargets } from "../../src/engine/behavior/FXParticleBehaviorTarget";
import type { FXNodeDefinition } from "../../src/engine/core/nodes/defineNode";
import type { FXValueType } from "../../src/engine/core/socket/FXValueType";
import { FX_VALUE_TYPES } from "../../src/engine/core/socket/FXValueType";
import { FX_STANDARD_NODES } from "../../src/engine/nodes-std/index";
import { nodeOperations } from "../../src/engine/probe/nodeOperations";
import { FXRenderNodeTexture } from "../../src/engine/render/nodes/FXRenderNodeTexture";
import { buildParticleTarget } from "../../src/engine/render/target/FXParticleRenderTarget";

const TARGET_INPUTS = new Map<string, FXValueType>(
  [
    ...buildParticleTarget().inputs,
    ...buildParticleBehaviorTargets().spawn.inputs,
    ...buildParticleBehaviorTargets().update.inputs,
  ].map((input) => [input.name, input.type]),
);

function definition(type: string): FXNodeDefinition {
  const found = FX_STANDARD_NODES.find((candidate) => candidate.type === type);
  if (found === undefined) {
    throw new Error(`no node "${type}"`);
  }
  return found;
}

/** The operations of a standard node of `type` with `params`, every input wired, at `type`. */
function count(
  type: string,
  resolvedType: FXValueType = FX_VALUE_TYPES.float,
  params: Readonly<Record<string, unknown>> = {},
): number | undefined {
  const found = definition(type);
  const node = found.createInstance(found.domain === "render" ? "render" : "behavior", params);
  return nodeOperations(node, {
    resolvedType,
    connected: new Set(node.inputs.map((socket) => socket.key)),
    targetInputs: TARGET_INPUTS,
    simulationSpace: "world",
  });
}

describe("nodeOperations", () => {
  it("counts every standard node at every type its constraint allows", () => {
    for (const found of FX_STANDARD_NODES) {
      const types = (found.describe().generic?.constraint ?? ["float"]).map(
        (id) => FX_VALUE_TYPES[id],
      );
      for (const type of types) {
        const operations = count(found.type, type);
        expect(operations, `${found.type} at ${type.id}`).toBeTypeOf("number");
        expect(operations! >= 0, `${found.type} at ${type.id}`).toBe(true);
      }
    }
  });

  it("counts a literal as nothing and an add as one operation a component", () => {
    expect(count("constant", FX_VALUE_TYPES.float, { type: "float" })).toBe(0);
    expect(count("binary-op", FX_VALUE_TYPES.float, { op: "add" })).toBe(1);
    expect(count("binary-op", FX_VALUE_TYPES.vec3, { op: "add" })).toBe(3);
    expect(count("add-scaled-vector", FX_VALUE_TYPES.vec3)).toBe(6);
  });

  it("weighs a transcendental above an add", () => {
    expect(count("binary-op", FX_VALUE_TYPES.float, { op: "power" })).toBeGreaterThan(
      count("binary-op", FX_VALUE_TYPES.float, { op: "add" })!,
    );
  });

  it("follows the octave count and the matrix size", () => {
    expect(count("noise", FX_VALUE_TYPES.vec3, { octaves: "6" })).toBeGreaterThan(
      count("noise", FX_VALUE_TYPES.vec3, { octaves: "1" })!,
    );
    const inverse = [FX_VALUE_TYPES.mat2, FX_VALUE_TYPES.mat3, FX_VALUE_TYPES.mat4].map((type) =>
      count("inverse", type)!,
    );
    expect(inverse[0]).toBeLessThan(inverse[1]);
    expect(inverse[1]).toBeLessThan(inverse[2]);
  });

  it("counts a manual node through the same build", () => {
    const surroundings = {
      resolvedType: FX_VALUE_TYPES.vec4,
      connected: new Set<string>(),
      targetInputs: TARGET_INPUTS,
      simulationSpace: "world" as const,
    };
    expect(nodeOperations(new FXRenderNodeTexture(""), surroundings)).toBe(0);
    const clamp = nodeOperations(new FXRenderNodeTexture("sheet", "clamp"), surroundings)!;
    expect(clamp).toBeGreaterThan(0);
    expect(nodeOperations(new FXRenderNodeTexture("sheet", "repeat"), surroundings)).toBe(
      clamp + 2,
    );
  });

  it("leaves out a node that does not build on its own", () => {
    const node = definition("noise").createInstance("behavior");
    expect(
      nodeOperations(node, {
        resolvedType: FX_VALUE_TYPES.vec3,
        connected: new Set(),
        targetInputs: TARGET_INPUTS,
        simulationSpace: "world",
      }),
    ).toBeUndefined();
  });
});
