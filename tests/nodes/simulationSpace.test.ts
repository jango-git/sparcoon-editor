import type { FXEmitterTransform } from "sparcoon";
import { FX_TRANSFORM_FEEDBACK_SIMULATION_MATRIX_UNIFORM } from "sparcoon";
import { describe, expect, it } from "vitest";

import { createEmptyGraph, type EditorGraph } from "../../src/domain/graphModel";
import { GraphKind } from "../../src/domain/nodePalette";
import { SPAWN_SINK_ID } from "../../src/domain/sinkIdentity";
import { readSpawnSinkConfig } from "../../src/domain/sinkMeta";
import { ensureSinks } from "../../src/domain/sinks";
import type { FXBehaviorNode } from "../../src/engine/behavior/FXBehaviorNode";
import { compileBehaviorBundle } from "../../src/engine/behavior/FXCompiledBehaviorBundle";
import { fusedVertexSource } from "../../src/engine/behavior/FXKernelBuildStandard.Internal";
import { particleBehaviorTargetsFor } from "../../src/engine/behavior/FXParticleBehaviorTarget";
import type { FXGraph } from "../../src/engine/core/FXGraph";
import { FXGraph as Graph } from "../../src/engine/core/FXGraph";
import {
  assembleBehaviorArtifact,
  assembleRenderArtifact,
} from "../../src/engine/emit/assembleArtifacts";
import { FXCompilerBaseline } from "../../src/engine/render/compiler/FXCompilerBaseline";
import type { FXRenderNode } from "../../src/engine/render/FXRenderNode";
import { buildParticleTarget } from "../../src/engine/render/target/FXParticleRenderTarget";
import { bind, graphOf, runKernel } from "../helpers/graphBuild";
import { behaviorRegistry, renderRegistry } from "../helpers/stdRegistry";

const behavior = behaviorRegistry();

/** A column-major mat4 that translates by `x` along x and scales by `scale`. */
function pose(x: number, scale = 1): number[] {
  return [scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, x, 0, 0, 1];
}

const NO_MOTION: readonly number[] = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

/** An emitter-space emitter's transform: the identity pose, `simulationMatrix` its world matrix,
 *  moving through the world by `simulationMotion`. */
function emitterSpace(
  simulationMatrix: readonly number[],
  simulationMotion: readonly number[] = NO_MOTION,
): FXEmitterTransform {
  return {
    worldMatrix: pose(0),
    velocity: [0, 0, 0],
    angularVelocity: [0, 0, 0],
    simulationMatrix,
    simulationMotion,
  };
}

/** From World of `kind`, its value `[1, 2, 3]`, bound to the spawn position. */
function fromWorld(kind: "point" | "direction"): FXGraph<FXBehaviorNode> {
  return graphOf(
    { from: behavior.create("from-world", { kind, value: [1, 2, 3] }) },
    [],
    [bind("position", "from", "out", "spawn")],
  );
}

function spawned(
  graph: FXGraph<FXBehaviorNode>,
  space: "world" | "emitter",
  simulationMotion?: readonly number[],
): number[] {
  return [
    ...runKernel(graph, {
      phase: "spawn",
      targets: particleBehaviorTargetsFor(graph, false, undefined, { simulationSpace: space }),
      emitter: emitterSpace(pose(10, 2), simulationMotion),
    }).position,
  ];
}

describe("simulation space", () => {
  it("reads World from a spawn sink without the parameter, and Emitter when set", () => {
    const graph = ensureSinks(createEmptyGraph(), GraphKind.Behavior);
    expect(readSpawnSinkConfig(graph).simulationSpace).toBe("world");
    const sink = graph.nodes[SPAWN_SINK_ID];
    const set: EditorGraph = {
      ...graph,
      nodes: {
        ...graph.nodes,
        [SPAWN_SINK_ID]: {
          ...sink,
          parameters: { ...sink.parameters, simulationSpace: "emitter" },
        },
      },
    };
    expect(readSpawnSinkConfig(set).simulationSpace).toBe("emitter");
  });

  it("hands World Matrix over as the identity in an emitter-space emitter", () => {
    const render = renderRegistry();
    const graph = new Graph<FXRenderNode>();
    graph.ingest({
      nodes: new Map([
        ["world", render.create("world-matrix", {})],
        ["color", render.create("constant", { type: "vec4", value: [1, 1, 1, 1] })],
      ]),
      connections: [],
      outputBindings: [
        { slot: "albedo", from: { nodeId: "color", socketKey: "out" } },
        { slot: "particleTransform", from: { nodeId: "world", socketKey: "out" } },
      ],
    });
    const shader = new FXCompilerBaseline().compile(
      graph,
      buildParticleTarget([], false, { simulationSpace: "emitter" }),
    );
    const vertex = shader.color.vertex.body.join("\n");
    expect(vertex).toContain("vec4(1.0, 0.0, 0.0, 0.0), vec4(0.0, 1.0, 0.0, 0.0)");
    expect(vertex).not.toContain("modelMatrix");
  });

  it("leaves a From World value as it is in a world-space emitter", () => {
    expect(spawned(fromWorld("point"), "world")).toEqual([1, 2, 3]);
  });

  it("brings a From World point and direction into an emitter-space emitter's frame", () => {
    const point = spawned(fromWorld("point"), "emitter");
    [-4.5, 1, 1.5].forEach((value, i) => expect(point[i]).toBeCloseTo(value, 5));
    const direction = spawned(fromWorld("direction"), "emitter");
    [0.5, 1, 1.5].forEach((value, i) => expect(direction[i]).toBeCloseTo(value, 5));
  });

  it("measures a Velocity From World against an emitter-space emitter where the velocity is taken", () => {
    const graph = graphOf(
      {
        wind: behavior.create("velocity-from-world", { velocity: [2, 4, 6], position: [1, 0, 0] }),
      },
      [],
      [bind("position", "wind", "out", "spawn")],
    );
    /* The emitter moves at 0.5 along x in its own axes and turns, a quarter along y per unit of x. */
    const motion = [0, 0.25, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 0, 0, 0];
    expect(spawned(graph, "world", motion)).toEqual([2, 4, 6]);
    const against = spawned(graph, "emitter", motion);
    [0.5, 1.75, 3].forEach((value, i) => expect(against[i]).toBeCloseTo(value, 5));
  });

  it("declares the simulation matrix in a GPU kernel only when an emitter-space graph reads it", () => {
    const source = (space: "world" | "emitter"): string => {
      const graph = fromWorld("point");
      const program = compileBehaviorBundle(
        graph,
        particleBehaviorTargetsFor(graph, true, undefined, { simulationSpace: space }),
      ).standardProgram;
      expect(program).toBeDefined();
      return program === undefined ? "" : fusedVertexSource(program);
    };
    expect(source("world")).not.toContain(FX_TRANSFORM_FEEDBACK_SIMULATION_MATRIX_UNIFORM);
    expect(source("emitter")).toContain(
      `uniform mat4 ${FX_TRANSFORM_FEEDBACK_SIMULATION_MATRIX_UNIFORM};`,
    );
  });

  it("marks the artifacts of an emitter-space emitter with its space", () => {
    const graph = graphOf(
      { shape: behavior.create("random-sphere-point", {}) },
      [],
      [bind("position", "shape", "position", "spawn")],
    );
    const kernel = compileBehaviorBundle(
      graph,
      particleBehaviorTargetsFor(graph, false, undefined, { simulationSpace: "emitter" }),
    ).kernel;
    expect(assembleBehaviorArtifact(kernel).simulationSpace).toBe("emitter");
  });

  it.each([
    [{ axis: "y", cameraModel: "point" }, "vec4(cameraPosition, 1.0)"],
    [{ axis: "all" }, "normalize((_2 * vec3(0.0, 0.0, 1.0)))"],
  ])("hands a billboard the camera in the emitter's frame (%o)", (parameters, expected) => {
    const render = renderRegistry();
    const graph = new Graph<FXRenderNode>();
    graph.ingest({
      nodes: new Map([
        ["look", render.create("look-at-camera", parameters)],
        ["compose", render.create("compose-transform", {})],
        ["color", render.create("constant", { type: "vec4", value: [1, 1, 1, 1] })],
      ]),
      connections: [
        {
          from: { nodeId: "look", socketKey: "out" },
          to: { nodeId: "compose", socketKey: "rotation" },
        },
      ],
      outputBindings: [
        { slot: "albedo", from: { nodeId: "color", socketKey: "out" } },
        { slot: "particleTransform", from: { nodeId: "compose", socketKey: "out" } },
      ],
    });
    const compile = (space: "world" | "emitter"): string => {
      const shader = new FXCompilerBaseline().compile(
        graph,
        buildParticleTarget([], false, { simulationSpace: space }),
      );
      const artifact = assembleRenderArtifact(
        shader,
        { type: "primitive", primitive: "plane" },
        [],
        "blending",
      );
      expect(artifact.simulationSpace).toBe(space === "world" ? undefined : space);
      return shader.color.vertex.body.join("\n");
    };
    expect(compile("world")).not.toContain("modelViewMatrix");
    expect(compile("world")).not.toContain(expected);
    expect(compile("emitter")).toContain(expected);
  });
});
