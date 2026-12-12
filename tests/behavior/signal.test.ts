import { FX_CORE_LIFECYCLE, FX_CORE_POSITION } from "sparcoon";
import { slotLayout } from "sparcoon/editor";
import { describe, expect, it } from "vitest";

import type { FXBehaviorNode } from "../../src/engine/behavior/FXBehaviorNode";
import { signalSlot } from "../../src/engine/behavior/FXKernelLifecycle.Internal";
import { compileParticleBehavior } from "../../src/engine/behavior/FXParticleBehaviorKernel.Internal";
import { compileBehaviorStandard } from "../../src/engine/behavior/FXParticleBehaviorKernelStandard.Internal";
import { buildParticleBehaviorTargets } from "../../src/engine/behavior/FXParticleBehaviorTarget";
import type { FXGraph } from "../../src/engine/core/FXGraph";
import { FX_VALUE_TYPES } from "../../src/engine/core/socket/FXValueType";
import { assembleBehaviorArtifact } from "../../src/engine/emit/assembleArtifacts";
import { readAttr } from "../helpers/attr";
import { bind, edge, graphOf } from "../helpers/graphBuild";
import { behaviorRegistry } from "../helpers/stdRegistry";

const reg = behaviorRegistry();

/** A plane at y = 0 raising `hit` on contact, and `always` on every update. */
function signaling(): FXGraph<FXBehaviorNode> {
  return graphOf(
    {
      v: readAttr("velocity", FX_VALUE_TYPES.vec3),
      c: reg.create("plane-collision", { point: [0, 0, 0], normal: [0, 1, 0], radius: 0.05 }),
      one: reg.create("constant", { type: "float", value: 1 }),
    },
    [edge("v", "value", "c", "velocity")],
    [bind(signalSlot("hit"), "c", "contact"), bind(signalSlot("always"), "one", "out")],
  );
}

/** The signals one update of particles at heights `heights` raises, as `[slot, signal]`. */
function raised(heights: readonly number[]): [number, number][] {
  const artifact = assembleBehaviorArtifact(compileParticleBehavior(signaling()));
  const layout = slotLayout(
    artifact.buffers.map((buffer) => ({ name: buffer.name, components: buffer.stride })),
  );
  const field = (name: string): number =>
    layout.fields.find((candidate) => candidate.name === name)?.offset ?? -1;
  const slots = new Float32Array(layout.stride * heights.length);
  for (const [index, height] of heights.entries()) {
    const start = index * layout.stride;
    slots[start + field(FX_CORE_POSITION) + 1] = height;
    slots[start + field("velocity") + 1] = -2;
    slots[start + field(FX_CORE_LIFECYCLE) + 1] = 1;
  }
  const signals: [number, number][] = [];
  artifact.update(
    slots,
    heights.length,
    0.016,
    0,
    artifact.bindings,
    {
      worldMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      velocity: [0, 0, 0],
      angularVelocity: [0, 0, 0],
      simulationMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      simulationMotion: [0, 0, 0, 0, 0, 0],
    },
    0,
    (slot, signal) => signals.push([slot, signal]),
  );
  return signals;
}

describe("signals", () => {
  it("lists the signals the update binds by name, the order the kernel numbers them in", () => {
    const artifact = assembleBehaviorArtifact(compileParticleBehavior(signaling()));
    expect(artifact.signals).toEqual(["always", "hit"]);
    expect(assembleBehaviorArtifact(compileParticleBehavior(graphOf({}, [], []))).signals).toBe(
      undefined,
    );
  });

  it("reports each signal of a live particle whose value is above 0.5", () => {
    expect(raised([0, 1])).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
    ]);
  });

  it("cannot be bound at spawn", () => {
    const one = { one: reg.create("constant", { type: "float", value: 1 }) };
    expect(() =>
      compileParticleBehavior(graphOf(one, [], [bind(signalSlot("hit"), "one", "out", "spawn")])),
    ).toThrow();
  });

  it("compiles to a GPU program that leaves signals out", () => {
    const targets = buildParticleBehaviorTargets([{ name: "velocity", type: FX_VALUE_TYPES.vec3 }]);
    expect(() => compileBehaviorStandard(signaling(), targets)).not.toThrow();
  });
});
