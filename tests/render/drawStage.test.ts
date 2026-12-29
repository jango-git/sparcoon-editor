import type { FXDrawInputs, FXRenderArtifact, FXValueSlot } from "sparcoon";
import { describe, expect, it } from "vitest";

import { liftDrawStage } from "../../src/engine/core/codegen/drawStage.Internal";
import { buildDrawCompute } from "../../src/engine/core/codegen/drawStageBuild.Internal";
import { classifyRates } from "../../src/engine/core/codegen/rates.Internal";
import type { FXExpr } from "../../src/engine/core/ir/FXExpr";
import { add, lit, mul, ref, swizzle } from "../../src/engine/core/ir/FXExprBuilder";
import { isImpureFunction } from "../../src/engine/core/ir/FXFunctions.Internal";
import type { FXValueType } from "../../src/engine/core/socket/FXValueType";
import { FX_VALUE_TYPES } from "../../src/engine/core/socket/FXValueType";
import type { FXCompiledShader } from "../../src/engine/render/compiler/FXCompiledShader";
import { FXCompilerStandard } from "../../src/engine/render/compiler/FXCompilerStandard";
import { RENDER_DRAW_INPUTS } from "../../src/engine/render/compiler/FXRenderDrawInputs.Internal";
import {
  buildParticleTarget,
  FX_MESH_TARGET,
  FX_PARTICLE_TARGET,
} from "../../src/engine/render/target/FXParticleRenderTarget";
import { FX_INPUT_RATE_RANK, renderRatePolicy } from "../../src/engine/render/target/FXTarget";
import { bind, edge, graphOf } from "../helpers/graphBuild";
import { fullRenderRegistry } from "../helpers/stdRegistry";

const reg = fullRenderRegistry();
const compiler = new FXCompilerStandard();
const FLOAT = FX_VALUE_TYPES.float;

/** Runs `shader`'s draw stage for one tick and returns its uniforms' values by name. */
function computed(
  shader: FXCompiledShader,
  inputs: Partial<FXDrawInputs>,
): Record<string, unknown> {
  const uniforms: Record<string, FXValueSlot<number | number[]>> = {};
  for (const [name, handle] of Object.entries(shader.uniforms)) {
    const value = handle.value as number | number[];
    uniforms[name] = { value: Array.isArray(value) ? [...value] : value };
  }
  const stage = shader.draw;
  if (stage === undefined) {
    throw new Error("no draw stage");
  }
  buildDrawCompute<NonNullable<FXRenderArtifact["compute"]>>(stage)(
    {
      time: 0,
      deltaTime: 0,
      modelMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      simulationMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      simulationMotion: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      objectVelocity: [0, 0, 0],
      objectAngularVelocity: [0, 0, 0],
      seed: 0,
      quality: 2,
      ...inputs,
    },
    uniforms,
  );
  return Object.fromEntries(Object.entries(uniforms).map(([name, slot]) => [name, slot.value]));
}

describe("the draw stage, compiled", () => {
  it("inverts the pose once per tick: the inverse moves a point back by the translation", () => {
    const graph = graphOf(
      {
        iwm: reg.create("inverse-world-matrix"),
        tp: reg.create("transform-point", { p: [1, 2, 3] }),
        compose: reg.create("compose-transform"),
        col: reg.create("constant", { type: "color", value: [1, 1, 1, 1] }),
      },
      [edge("iwm", "out", "tp", "m"), edge("tp", "out", "compose", "position")],
      [bind("particleTransform", "compose", "out"), bind("albedo", "col", "out")],
    );
    const shader = compiler.compile(graph, FX_PARTICLE_TARGET);
    const transform = shader.color.outputs["particleTransform"] ?? "";
    const pose = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1];
    const matrix = computed(shader, { modelMatrix: pose })[transform] as number[];
    expect(matrix.slice(12, 15)).toEqual([-4, 2, 3]);
  });

  it("composes the scale, the rotation and the pivot shift into one matrix", () => {
    const graph = graphOf(
      {
        world: reg.create("world-matrix"),
        rotation: reg.create("matrix-to-mat3"),
        compose: reg.create("compose-transform", {
          position: [10, 20, 30],
          scale: [2, 3, 4],
          pivot: [1, 0.5, 0.25],
        }),
        col: reg.create("constant", { type: "color", value: [1, 1, 1, 1] }),
      },
      [edge("world", "out", "rotation", "m"), edge("rotation", "out", "compose", "rotation")],
      [bind("particleTransform", "compose", "out"), bind("albedo", "col", "out")],
    );
    const shader = compiler.compile(graph, FX_PARTICLE_TARGET);
    /* A quarter turn about z: x goes to y, y to -x. */
    const modelMatrix = [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const transform = shader.color.outputs["particleTransform"] ?? "";
    const matrix = computed(shader, { modelMatrix })[transform] as number[];
    [0, 2, 0, 0, -3, 0, 0, 0, 0, 0, 4, 0, 11.5, 18, 29, 1].forEach((value, index) =>
      expect(matrix[index]).toBeCloseTo(value),
    );
  });

  it("computes the camera of an emitter-space emitter's frame once per tick", () => {
    const graph = graphOf(
      {
        look: reg.create("look-at-camera", { axis: "y", cameraModel: "point" }),
        compose: reg.create("compose-transform"),
        col: reg.create("constant", { type: "color", value: [1, 1, 1, 1] }),
      },
      [edge("look", "out", "compose", "rotation")],
      [bind("particleTransform", "compose", "out"), bind("albedo", "col", "out")],
    );
    const shader = compiler.compile(
      graph,
      buildParticleTarget([], false, { simulationSpace: "emitter" }),
    );
    expect(shader.color.vertex.body.join("\n")).not.toContain("Inverse");
    const inverse = Object.values(
      computed(shader, {
        simulationMatrix: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 5, 0, 0, 1],
      }),
    ).find((value) => Array.isArray(value) && value.length === 16) as number[];
    [-2.5, 0, 0].forEach((value, i) => expect(inverse[12 + i]).toBeCloseTo(value));
  });

  it("computes a world velocity against an emitter-space emitter once per tick", () => {
    const graph = graphOf(
      {
        wind: reg.create("velocity-from-world", { velocity: [2, 4, 6], position: [1, 0, 0] }),
        compose: reg.create("compose-transform"),
        col: reg.create("constant", { type: "color", value: [1, 1, 1, 1] }),
      },
      [edge("wind", "out", "compose", "position")],
      [bind("particleTransform", "compose", "out"), bind("albedo", "col", "out")],
    );
    const moving = {
      simulationMatrix: [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 5, 0, 0, 1],
      simulationMotion: [0, 0.25, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 0, 0, 0],
    };
    const placed = (shader: FXCompiledShader): number[] => {
      const transform = shader.color.outputs["particleTransform"] ?? "";
      return (computed(shader, moving)[transform] as number[]).slice(12, 15);
    };
    const inEmitter = placed(
      compiler.compile(graph, buildParticleTarget([], false, { simulationSpace: "emitter" })),
    );
    [0.5, 1.75, 3].forEach((value, i) => expect(inEmitter[i]).toBeCloseTo(value));
    /* The velocity as it is in a world-space emitter: nothing left to compute per tick. */
    expect(compiler.compile(graph, FX_PARTICLE_TARGET).draw).toBeUndefined();
  });

  it("computes a Quality node once per tick from the level it draws at", () => {
    const graph = graphOf(
      {
        q: reg.create("quality", { low: 1, medium: 2, high: 3 }),
        col: reg.create("constant", { type: "color", value: [1, 1, 1, 1] }),
      },
      [],
      [bind("alphaThreshold", "q", "out"), bind("albedo", "col", "out")],
    );
    const shader = compiler.compile(graph, FX_PARTICLE_TARGET);
    const threshold = shader.color.outputs["alphaThreshold"] ?? "";
    expect([0, 1, 2].map((quality) => computed(shader, { quality })[threshold])).toEqual([1, 2, 3]);
  });

  it("keeps a constant on the GPU and never makes it a uniform", () => {
    const graph = graphOf(
      {
        col: reg.create("constant", { type: "color", value: [1, 0.5, 0.25, 1] }),
      },
      [],
      [bind("albedo", "col", "out")],
    );
    const shader = compiler.compile(graph, FX_MESH_TARGET);
    expect(shader.draw).toBeUndefined();
    expect(Object.keys(shader.uniforms)).toEqual([]);
  });
});

/** A local for `liftDrawStage`: its name, IR and type. */
function local(name: string, expr: FXExpr, type: FXValueType = FLOAT) {
  return { name, expr, type };
}
const time = ref("targetInput", "u_time", FLOAT);
const uv = ref("targetInput", "p_uv", FX_VALUE_TYPES.vec2);

/** Lifts `fragment` (no vertex locals) with slots reading `slots`, every root fitting unless not. */
function lift(
  fragment: ReturnType<typeof local>[],
  slots: string[],
  fits = true,
): ReturnType<typeof liftDrawStage<ReturnType<typeof local>>> {
  const rates = classifyRates(fragment, renderRatePolicy(FX_PARTICLE_TARGET, isImpureFunction));
  let next = 0;
  return liftDrawStage([[], fragment], [new Set(), new Set(slots)], rates, {
    ...RENDER_DRAW_INPUTS,
    rate: FX_INPUT_RATE_RANK.frame,
    minimumCost: [3, 0],
    fits: () => fits,
    declareUniform: () => `u_draw_${String(next++)}`,
  });
}

/** Lifts `vertex` (no fragment locals) with vertex slots reading `slots`. */
function liftVertex(
  vertex: ReturnType<typeof local>[],
  slots: string[],
): ReturnType<typeof liftDrawStage<ReturnType<typeof local>>> {
  const rates = classifyRates(vertex, renderRatePolicy(FX_PARTICLE_TARGET, isImpureFunction));
  let next = 0;
  return liftDrawStage([vertex, []], [new Set(slots), new Set()], rates, {
    ...RENDER_DRAW_INPUTS,
    rate: FX_INPUT_RATE_RANK.frame,
    minimumCost: [3, 0],
    fits: () => true,
    declareUniform: () => `u_draw_${String(next++)}`,
  });
}

describe("liftDrawStage - what a value must cost", () => {
  const age = ref("targetInput", "PARTICLE_AGE", FLOAT);

  it("leaves a value of an operation or two to the vertex stage", () => {
    const lifted = liftVertex(
      [local("fast", mul(time, lit(2))), local("shade", mul(ref("local", "fast", FLOAT), age))],
      ["shade"],
    );
    expect(lifted.stage).toBeUndefined();
    expect(lifted.stages[0].map((each) => each.name)).toEqual(["fast", "shade"]);
  });

  it("lifts a vertex value of a few operations", () => {
    const lifted = liftVertex(
      [
        local("fast", add(mul(add(time, lit(1)), lit(2)), lit(3))),
        local("shade", mul(ref("local", "fast", FLOAT), age)),
      ],
      ["shade"],
    );
    expect(lifted.stages[0].map((each) => each.name)).toEqual(["shade"]);
  });

  it("lifts a fragment value of any cost", () => {
    const lifted = lift(
      [
        local("fast", mul(time, lit(2))),
        local(
          "shade",
          mul(ref("local", "fast", FLOAT), ref("targetInput", "p_cameraDistance", FLOAT)),
        ),
      ],
      ["shade"],
    );
    expect(lifted.stages[1].map((each) => each.name)).toEqual(["shade"]);
  });
});

describe("liftDrawStage", () => {
  it("makes only what the GPU reads a uniform, computing the rest on the CPU alone", () => {
    const lifted = lift(
      [
        local("scaled", mul(time, lit(2))),
        local("wave", add(ref("local", "scaled", FLOAT), lit(1))),
        local(
          "shade",
          mul(ref("local", "wave", FLOAT), ref("targetInput", "p_cameraDistance", FLOAT)),
        ),
      ],
      ["shade"],
    );
    expect(lifted.stages[1].map((each) => each.name)).toEqual(["shade"]);
    expect(lifted.stage?.statements.join("\n")).toContain('uniforms["u_draw_0"].value = wave;');
  });

  it("computes an alias read on the GPU and by a lifted value on both sides (and ends)", () => {
    // `clock` costs nothing (an alias of the uniform) and both the GPU and `fast` read it.
    const lifted = lift(
      [
        local("clock", time),
        local("fast", mul(ref("local", "clock", FLOAT), lit(3))),
        local(
          "out",
          add(
            mul(ref("local", "clock", FLOAT), ref("targetInput", "p_cameraDistance", FLOAT)),
            ref("local", "fast", FLOAT),
          ),
        ),
      ],
      ["out"],
    );
    // `fast` lifts; `clock`, an alias, is computed on both sides (on the CPU, read through) and
    // never a uniform.
    const statements = lifted.stage?.statements.join("\n") ?? "";
    expect(statements).toContain("const fast = ((inputs.time * 3));");
    expect(statements).toContain('uniforms["u_draw_0"].value = fast;');
    expect(lifted.stages[1].map((each) => each.name)).toEqual(["clock", "out"]);
  });

  it("keeps a shared alias an output slot reads, dropping one nothing on the GPU reads", () => {
    const lifted = lift(
      [
        local("clock", time),
        local("unused", time),
        local("fast", mul(ref("local", "unused", FLOAT), lit(3))),
        local(
          "shade",
          mul(ref("local", "fast", FLOAT), ref("targetInput", "p_cameraDistance", FLOAT)),
        ),
      ],
      ["clock", "shade"],
    );
    expect(lifted.stages[1].map((each) => each.name)).toEqual(["clock", "shade"]);
  });

  it("drops a dead local, which may read a value only the CPU computes", () => {
    const lifted = lift(
      [
        local("wave", mul(time, lit(2))),
        local("raised", add(ref("local", "wave", FLOAT), lit(1))),
        local(
          "dead",
          mul(ref("local", "wave", FLOAT), ref("targetInput", "p_cameraDistance", FLOAT)),
        ),
        local(
          "shade",
          mul(ref("local", "raised", FLOAT), ref("targetInput", "p_cameraDistance", FLOAT)),
        ),
      ],
      ["shade"],
    );
    expect(lifted.stages[1].map((each) => each.name)).toEqual(["shade"]);
  });

  it("reads a vector's component apart from a value named like that component", () => {
    const VEC3 = FX_VALUE_TYPES.vec3;
    const lifted = lift(
      [
        local("tinted", mul(ref("uniform", "u_param_tint", VEC3), time), VEC3),
        local(
          "sum",
          add(
            swizzle(ref("local", "tinted", VEC3), "x"),
            mul(ref("uniform", "u_param_tint_x", FLOAT), time),
          ),
        ),
        local(
          "shade",
          mul(ref("local", "sum", FLOAT), ref("targetInput", "p_cameraDistance", FLOAT)),
        ),
      ],
      ["shade"],
    );
    const statements = lifted.stage?.statements.join("\n") ?? "";
    expect(statements).toContain('uniforms["u_param_tint"].value[0]');
    expect(statements).toContain('uniforms["u_param_tint_x"].value');
    expect(statements).not.toContain('uniforms["u_param_tint_x"].value[');
  });

  it("lifts nothing when the uniforms do not fit", () => {
    const fragment = [
      local("wave", mul(time, lit(2))),
      local(
        "shade",
        mul(ref("local", "wave", FLOAT), ref("targetInput", "p_cameraDistance", FLOAT)),
      ),
    ];
    const lifted = lift(fragment, ["shade"], false);
    expect(lifted.stage).toBeUndefined();
    expect(lifted.stages[1]).toEqual(fragment);
  });

  it("never lifts a random value", () => {
    const random: FXExpr = { kind: "call", type: FLOAT, fn: "rand", args: [] };
    const lifted = lift([local("noise", mul(random, time))], ["noise"]);
    expect(lifted.stage).toBeUndefined();
  });

  it("never lifts what reads a per-vertex input", () => {
    const lifted = lift([local("drift", mul(uv, time), FX_VALUE_TYPES.vec2)], ["drift"]);
    expect(lifted.stage).toBeUndefined();
  });
});
