import { type FXBehaviorArtifact, FXWorld } from "sparcoon";
import { FXEmitter } from "sparcoon/editor";
import { BufferAttribute, BufferGeometry } from "three";
import { describe, expect, it } from "vitest";

import type { FXBehaviorNode } from "../../src/engine/behavior/FXBehaviorNode";
import { compileBehaviorBundle } from "../../src/engine/behavior/FXCompiledBehaviorBundle";
import { fusedVertexSource } from "../../src/engine/behavior/FXKernelBuildStandard.Internal";
import { particleBehaviorTargetsFor } from "../../src/engine/behavior/FXParticleBehaviorTarget";
import { isFXCompilerErrorException } from "../../src/engine/core/compiler/FXCompilerError";
import type { FXGraph } from "../../src/engine/core/FXGraph";
import type { FXVertexAttribute } from "../../src/engine/core/nodes/vertexAttributes";
import {
  assembleBehaviorArtifact,
  assembleGpuKernelArtifact,
} from "../../src/engine/emit/assembleArtifacts";
import { unlitArtifact } from "../helpers/artifacts";
import { bind, edge, graphOf } from "../helpers/graphBuild";
import { fullBehaviorRegistry } from "../helpers/stdRegistry";

const reg = fullBehaviorRegistry();

const WAVE: FXVertexAttribute = { name: "_wave", type: "float" };
const COLOR: FXVertexAttribute = { name: "color", type: "vec3" };
const UV: FXVertexAttribute = { name: "uv", type: "vec2" };

/**
 * A graph spawning each particle at the point's vec3 `color`, all of one seed, with `_wave` as its
 * x when asked. The attributes `declared` are on the node whether read or not.
 */
function graphReading(
  declared: readonly FXVertexAttribute[],
  { mesh = "rock", wave = false } = {},
): FXGraph<FXBehaviorNode> {
  return graphOf(
    {
      mesh: reg.create("random-mesh-point", { mesh, attributes: declared }),
      life: reg.create("lifetime", { min: 5, max: 5 }),
      seed: reg.create("constant", { type: "vec3", value: [3, 1, 4] }),
    },
    [edge("seed", "out", "mesh", "seed")],
    [
      wave
        ? bind("positionX", "mesh", "_wave", "spawn")
        : bind("position", "mesh", "color", "spawn"),
      bind("lifetime", "life", "value", "spawn"),
    ],
  );
}

/** A triangle with a color and a wave on its corners. */
function rock(): BufferGeometry {
  const geometry = new BufferGeometry();
  const set = (name: string, size: number, values: readonly number[]): void => {
    geometry.setAttribute(name, new BufferAttribute(new Float32Array(values), size));
  };
  set("position", 3, [0, 0, 0, 1, 0, 0, 0, 1, 0]);
  set("normal", 3, [0, 0, 1, 0, 0, 1, 0, 0, 1]);
  // The corner's own weight in each channel, so a point's color is its barycentric weights.
  set("color", 3, [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  set("_wave", 1, [2, 4, 8]);
  return geometry;
}

/** Where the first newborn of `graph` lands on the CPU. */
function newborn(graph: FXGraph<FXBehaviorNode>): readonly number[] {
  const { kernel } = compileBehaviorBundle(graph, particleBehaviorTargetsFor(graph));
  const behavior = assembleBehaviorArtifact(kernel);
  const strides = behavior.buffers.map((buffer) => buffer.stride);
  const at = behavior.buffers.findIndex((buffer) => buffer.name === "position");
  const offset = strides.slice(0, at).reduce((sum, stride) => sum + stride, 0);
  const stride = strides.reduce((sum, each) => sum + each, 0);
  let position: readonly number[] = [];
  const observed: FXBehaviorArtifact = {
    ...behavior,
    spawn(slots, start, births, ...rest): void {
      behavior.spawn?.(slots, start, births, ...rest);
      const first = start * stride + offset;
      position = [...slots.subarray(first, first + 3)];
    },
  };
  const emitter = FXEmitter.fromArtifacts(observed, {
    particles: unlitArtifact(),
    geometries: { rock: rock() },
    expectedCapacity: 1,
  });
  try {
    emitter.burst(1);
    FXWorld.update(0);
  } finally {
    emitter.destroy();
  }
  return position;
}

function errorCodeOf(run: () => void): string | undefined {
  try {
    run();
  } catch (error) {
    return isFXCompilerErrorException(error) ? error.error.code : undefined;
  }
  return undefined;
}

describe("vertex attributes of a mesh point", () => {
  it("come interpolated at the point, as the mesh stores them", () => {
    const weights = newborn(graphReading([COLOR]));
    expect(weights.reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 5);
    expect(Math.min(...weights)).toBeGreaterThan(0);
    const [wave] = newborn(graphReading([COLOR, WAVE], { wave: true }));
    expect(wave).toBeCloseTo(2 * weights[0] + 4 * weights[1] + 8 * weights[2], 4);
  });

  it("are asked of the mesh only where the graph reads them", () => {
    const graph = graphReading([UV, WAVE, COLOR]);
    const { kernel, standardProgram } = compileBehaviorBundle(
      graph,
      particleBehaviorTargetsFor(graph, true),
    );
    if (standardProgram === undefined) {
      throw new Error("no GPU program");
    }
    const surface = { mesh: "rock", attributes: [{ name: "color", components: 3 }] };
    expect(Object.values(assembleBehaviorArtifact(kernel).surfaces ?? {})).toEqual([surface]);
    expect(Object.values(assembleGpuKernelArtifact(standardProgram).surfaces ?? {})).toEqual([
      surface,
    ]);
    expect(fusedVertexSource(standardProgram)).toContain("_vertices;");
  });

  it("are zero with no mesh picked", () => {
    expect(newborn(graphReading([COLOR], { mesh: "" }))).toEqual([0, 0, 0]);
  });

  it("are outputs of the node, and part of what it compiles from", () => {
    const node = reg.create("random-mesh-point", { mesh: "rock" });
    const keys = (): string[] => node.outputs.map((socket) => socket.key);
    const before = node.cacheKey?.();
    expect(keys()).toEqual(["position", "normal"]);
    node.applyParams?.({ mesh: "rock", attributes: [WAVE, UV] });
    expect(keys()).toEqual(["position", "normal", "_wave", "uv"]);
    expect(node.assetReads).toEqual([{ kind: "mesh", name: "rock", attributes: [WAVE, UV] }]);
    expect(node.cacheKey?.()).not.toBe(before);
    node.applyParams?.({ mesh: "rock" });
    expect(keys()).toEqual(["position", "normal"]);
    expect(node.cacheKey?.()).toBe(before);
  });

  it("must be a list of names and types, clear of the node's own outputs", () => {
    const refused = [
      "_wave",
      [WAVE, WAVE],
      [{ name: "position", type: "vec3" }],
      [{ name: "my wave", type: "float" }],
      [{ name: "_wave", type: "mat4" }],
    ];
    for (const attributes of refused) {
      expect(
        errorCodeOf(() => reg.create("random-mesh-point", { mesh: "rock", attributes })),
        JSON.stringify(attributes),
      ).toBe("bad-vertex-attributes");
    }
  });
});
