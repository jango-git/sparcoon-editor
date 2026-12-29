import {
  FX_OBJECT_ENTRIES,
  FX_TRANSFORM_FEEDBACK_SIMULATION_MOTION_UNIFORM,
  type FXBehaviorArtifact,
  type FXKernelSurface,
  type FXSimulationSpace,
  FXWorld,
} from "sparcoon";
import { FXEmitter } from "sparcoon/editor";
import {
  Bone,
  BufferAttribute,
  BufferGeometry,
  Matrix3,
  Matrix4,
  Mesh,
  Skeleton,
  SkinnedMesh,
  Vector3,
} from "three";
import { describe, expect, it } from "vitest";

import { compileBehaviorBundle } from "../../src/engine/behavior/FXCompiledBehaviorBundle";
import { fusedVertexSource } from "../../src/engine/behavior/FXKernelBuildStandard.Internal";
import { particleBehaviorTargetsFor } from "../../src/engine/behavior/FXParticleBehaviorTarget";
import { artifactSpaceField } from "../../src/engine/core/space/simulationSpace";
import {
  assembleBehaviorArtifact,
  assembleGpuKernelArtifact,
} from "../../src/engine/emit/assembleArtifacts";
import { unlitArtifact } from "../helpers/artifacts";
import { bind, edge, graphOf } from "../helpers/graphBuild";
import { fullBehaviorRegistry } from "../helpers/stdRegistry";

const reg = fullBehaviorRegistry();

type FXNode = "random-mesh-point" | "random-scene-mesh-point" | "random-skinned-mesh-point";
type FXOutput = "position" | "normal" | "velocity";

/** A graph spawning each particle at the `output` of a `node` on the asset "arm", all of one
 *  seed. */
function graphPlacingAt(node: FXNode, output: FXOutput) {
  return graphOf(
    {
      mesh: reg.create(node, { mesh: "arm" }),
      life: reg.create("lifetime", { min: 5, max: 5 }),
      seed: reg.create("constant", { type: "vec3", value: [3, 1, 4] }),
    },
    [edge("seed", "out", "mesh", "seed")],
    [bind("position", "mesh", output, "spawn"), bind("lifetime", "life", "value", "spawn")],
  );
}

const CORNERS = [new Vector3(0, 0, 0), new Vector3(1, 0, 0), new Vector3(0, 1, 0)];

function triangle(): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setFromPoints(CORNERS);
  geometry.setAttribute(
    "normal",
    new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3),
  );
  return geometry;
}

/**
 * {@link triangle} bound to two bones, the mesh placed at x = 2. Bound with an identity bind
 * matrix, as GLTFLoader binds before the world matrices are updated, it is drawn at x = 0;
 * bound after, at x = 2.
 */
function arm(boundBeforeWorld = false): SkinnedMesh {
  const geometry = triangle();
  geometry.setAttribute(
    "skinIndex",
    new BufferAttribute(new Uint16Array([0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4),
  );
  geometry.setAttribute(
    "skinWeight",
    new BufferAttribute(new Float32Array([1, 0, 0, 0, 0.25, 0.75, 0, 0, 1, 0, 0, 0]), 4),
  );
  const mesh = new SkinnedMesh(geometry);
  const root = new Bone();
  const tip = new Bone();
  tip.position.y = 1;
  root.add(tip);
  mesh.add(root);
  mesh.position.x = 2;
  mesh.updateMatrixWorld(true);
  const skeleton = new Skeleton([root, tip]);
  mesh.bind(skeleton, boundBeforeWorld ? new Matrix4() : undefined);
  mesh.updateMatrixWorld(true);
  return mesh;
}

/** {@link triangle} at (2, 0, 1), turned about z and stretched along x. */
function rock(): Mesh {
  const mesh = new Mesh(triangle());
  mesh.position.set(2, 0, 1);
  mesh.rotation.z = 0.5;
  mesh.scale.set(3, 1, 1);
  mesh.updateMatrixWorld(true);
  return mesh;
}

/** Bends the arm and poses its skeleton, as three's render would. */
function pose(mesh: SkinnedMesh): void {
  const [root, tip] = mesh.skeleton.bones;
  root.rotation.set(0, 0, 0.4);
  tip.rotation.set(0.3, 0, -0.7);
  tip.position.set(0.2, 1, 0);
  mesh.updateMatrixWorld(true);
  mesh.skeleton.update();
}

/**
 * What the newborns of `run` read at `output` of `node` on the CPU, in an emitter simulating in
 * `space`; `run` calls `birth` for one, and moves the emitter it is given.
 */
function newbornsReading(
  node: FXNode,
  output: FXOutput,
  mesh: Mesh,
  run: (birth: () => void, emitter: FXEmitter) => void,
  space: FXSimulationSpace = "world",
): Vector3[] {
  const graph = graphPlacingAt(node, output);
  const { kernel } = compileBehaviorBundle(
    graph,
    particleBehaviorTargetsFor(graph, false, undefined, { simulationSpace: space }),
  );
  const behavior = assembleBehaviorArtifact(kernel);
  const stride = behavior.buffers.reduce((sum, buffer) => sum + buffer.stride, 0);
  let offset = 0;
  for (const buffer of behavior.buffers) {
    if (buffer.name === "position") {
      break;
    }
    offset += buffer.stride;
  }
  const read: Vector3[] = [];
  const spawn = behavior.spawn;
  const observed: FXBehaviorArtifact = {
    ...behavior,
    spawn(slots, start, births, ...rest): void {
      spawn?.(slots, start, births, ...rest);
      read.push(new Vector3().fromArray(slots, start * stride + offset));
    },
  };
  const emitter = FXEmitter.fromArtifacts(observed, {
    particles: { ...unlitArtifact(), ...artifactSpaceField(space) },
    geometries: { arm: mesh.geometry },
    meshes: { arm: mesh },
    expectedCapacity: 4,
  });
  try {
    run(() => {
      emitter.burst(1);
      FXWorld.update(0);
    }, emitter);
  } finally {
    emitter.destroy();
  }
  return read;
}

/** What one newborn reads at `output` of `node`. */
function newbornReading(node: FXNode, output: FXOutput, mesh: Mesh): Vector3 {
  return newbornsReading(node, output, mesh, (birth) => birth())[0] ?? new Vector3();
}

/** The point the seed draws on the triangle, as a shape, in its own space. */
function shapePoint(): Vector3 {
  return newbornReading("random-mesh-point", "position", rock());
}

/** The weights of the corners at `point`, on the triangle's plane. */
function weightsAt(point: Vector3): [number, number, number] {
  return [1 - point.x - point.y, point.x, point.y];
}

/** Where three draws corner `corner` of `mesh` in its pose: in the world. */
function drawn(mesh: SkinnedMesh, corner: number, vector = CORNERS[corner]): Vector3 {
  return mesh.applyBoneTransform(corner, vector.clone()).applyMatrix4(mesh.matrixWorld);
}

describe("random-scene-mesh-point", () => {
  it("puts the point and the normal where three draws the mesh", () => {
    const mesh = rock();
    const position = newbornReading("random-scene-mesh-point", "position", mesh);
    expect(position.distanceTo(shapePoint().applyMatrix4(mesh.matrixWorld))).toBeLessThan(1e-5);
    const normal = newbornReading("random-scene-mesh-point", "normal", mesh);
    const expected = new Vector3(0, 0, 1)
      .applyMatrix3(new Matrix3().getNormalMatrix(mesh.matrixWorld))
      .normalize();
    expect(normal.distanceTo(expected)).toBeLessThan(1e-5);
  });

  it("moves with the mesh between its previous place and this one", () => {
    const mesh = rock();
    const [still, moving] = newbornsReading(
      "random-scene-mesh-point",
      "velocity",
      mesh,
      (birth) => {
        FXWorld.update(0.02);
        birth();
        mesh.position.x += 0.1;
        mesh.updateMatrixWorld(true);
        FXWorld.update(0.02);
        birth();
      },
    );
    expect(still.length()).toBe(0);
    expect(moving.distanceTo(new Vector3(5, 0, 0))).toBeLessThan(1e-3);
  });

  it("measures the velocity against an emitter-space emitter, none for a mesh that moves with it", () => {
    const velocityWhile = (emitterMoves: boolean): Vector3 => {
      const mesh = rock();
      const read = newbornsReading(
        "random-scene-mesh-point",
        "velocity",
        mesh,
        (_birth, emitter) => {
          FXWorld.update(0.02);
          mesh.position.x += 0.1;
          mesh.updateMatrixWorld(true);
          if (emitterMoves) {
            emitter.position.x += 0.1;
          }
          /* Born in the tick that measures the emitter's move, not in a paused one after it. */
          emitter.burst(1);
          FXWorld.update(0.02);
        },
        "emitter",
      );
      return read[0] ?? new Vector3(Number.NaN);
    };
    expect(velocityWhile(true).length()).toBeLessThan(1e-3);
    expect(velocityWhile(false).distanceTo(new Vector3(5, 0, 0))).toBeLessThan(1e-3);
  });
});

describe("random-skinned-mesh-point", () => {
  it("puts the unposed point where three draws the mesh at rest, then skins it as three draws it", () => {
    for (const boundBeforeWorld of [false, true]) {
      const mesh = arm(boundBeforeWorld);
      const [unposed, posed] = newbornsReading(
        "random-skinned-mesh-point",
        "position",
        mesh,
        (birth) => {
          birth();
          pose(mesh);
          birth();
        },
      );
      const raw = shapePoint();
      expect(unposed.distanceTo(raw.clone().applyMatrix4(mesh.bindMatrix))).toBeLessThan(1e-5);
      const expected = new Vector3();
      weightsAt(raw).forEach((weight, corner) => {
        expected.addScaledVector(drawn(mesh, corner), weight);
      });
      expect(posed.distanceTo(expected)).toBeLessThan(1e-5);
    }
  });

  it("skins a mesh in the detached bind mode where three draws it, moved by its own world matrix", () => {
    const mesh = arm();
    mesh.bindMode = "detached";
    mesh.position.set(-3, 1, 2);
    pose(mesh);
    const position = newbornReading("random-skinned-mesh-point", "position", mesh);
    const expected = new Vector3();
    weightsAt(shapePoint()).forEach((weight, corner) => {
      expected.addScaledVector(drawn(mesh, corner), weight);
    });
    expect(position.distanceTo(expected)).toBeLessThan(1e-5);
  });

  it("turns the normal with the skin", () => {
    const mesh = arm();
    const [unposed, posed] = newbornsReading(
      "random-skinned-mesh-point",
      "normal",
      mesh,
      (birth) => {
        birth();
        pose(mesh);
        birth();
      },
    );
    expect(unposed.distanceTo(new Vector3(0, 0, 1))).toBeLessThan(1e-5);
    const expected = new Vector3();
    weightsAt(shapePoint()).forEach((weight, corner) => {
      const base = CORNERS[corner];
      const tip = drawn(mesh, corner, base.clone().add(new Vector3(0, 0, 1)));
      expected.addScaledVector(tip.sub(drawn(mesh, corner)), weight);
    });
    expect(posed.distanceTo(expected.normalize())).toBeLessThan(1e-5);
  });

  it("moves at the surface's velocity between the previous pose and this one", () => {
    const mesh = arm();
    const [still, moving] = newbornsReading(
      "random-skinned-mesh-point",
      "velocity",
      mesh,
      (birth) => {
        mesh.skeleton.update();
        FXWorld.update(0.02);
        birth();
        pose(mesh);
        FXWorld.update(0.02);
        birth();
      },
    );
    expect(still.length()).toBe(0);
    const expected = new Vector3();
    weightsAt(shapePoint()).forEach((weight, corner) => {
      const from = CORNERS[corner].clone().applyMatrix4(mesh.matrixWorld);
      expected.addScaledVector(drawn(mesh, corner).sub(from), weight / 0.02);
    });
    expect(moving.distanceTo(expected)).toBeLessThan(1e-3);
    expect(expected.length()).toBeGreaterThan(1);
  });

  it("counts the whole mesh's move in the velocity", () => {
    const mesh = arm();
    const [, moving] = newbornsReading("random-skinned-mesh-point", "velocity", mesh, (birth) => {
      mesh.skeleton.update();
      FXWorld.update(0.02);
      birth();
      mesh.position.z += 0.1;
      mesh.updateMatrixWorld(true);
      mesh.skeleton.update();
      FXWorld.update(0.02);
      birth();
    });
    expect(moving.distanceTo(new Vector3(0, 0, 5))).toBeLessThan(1e-3);
  });
});

describe("scene mesh point artifacts", () => {
  /** The fused GPU program and the JS artifact of a graph placing particles at `output`. */
  function artifactsPlacingAt(node: FXNode, output: FXOutput, space: FXSimulationSpace = "world") {
    const graph = graphPlacingAt(node, output);
    const bundle = compileBehaviorBundle(
      graph,
      particleBehaviorTargetsFor(graph, true, undefined, { simulationSpace: space }),
    );
    const program = bundle.standardProgram;
    if (program === undefined) {
      throw new Error("no GPU program");
    }
    return { program, behavior: assembleBehaviorArtifact(bundle.kernel) };
  }

  /** The one surface of `surfaces`, and its binding. */
  function onlySurface(surfaces: Readonly<Record<string, FXKernelSurface>> | undefined) {
    const entries = Object.entries(surfaces ?? {});
    expect(entries).toHaveLength(1);
    const [binding, surface] = entries[0];
    return { binding, surface };
  }

  it("declares a skinned mesh's tables, entries and bones in both artifacts", () => {
    const { program, behavior } = artifactsPlacingAt("random-skinned-mesh-point", "position");
    const { binding: uniform, surface } = onlySurface(program.resources.surfaces);
    expect(surface).toEqual({
      mesh: "arm",
      pose: "skinned",
      attributes: [
        { name: "skinIndex", components: 4 },
        { name: "skinWeight", components: 4 },
        { name: "position", components: 3 },
      ],
    });
    const source = fusedVertexSource(program);
    expect(source).toContain(`uniform sampler2D ${uniform};`);
    expect(source).toContain(`uniform sampler2D ${uniform}_vertices;`);
    expect(source).toContain(`uniform sampler2D ${uniform}_bones;`);
    expect(source).toContain(`uniform vec4 ${uniform}_object[${String(FX_OBJECT_ENTRIES)}];`);
    expect(assembleGpuKernelArtifact(program).surfaces).toEqual({ [uniform]: surface });

    const onCPU = onlySurface(behavior.surfaces);
    expect(onCPU.surface).toEqual(surface);
    expect(Object.keys(behavior.bindings)).not.toContain(onCPU.binding);
  });

  it("declares a mesh's tables and entries, and no bones", () => {
    const { program, behavior } = artifactsPlacingAt("random-scene-mesh-point", "position");
    const { binding: uniform, surface } = onlySurface(program.resources.surfaces);
    expect(surface).toEqual({
      mesh: "arm",
      pose: "object",
      attributes: [{ name: "position", components: 3 }],
    });
    const source = fusedVertexSource(program);
    expect(source).toContain(`uniform vec4 ${uniform}_object[${String(FX_OBJECT_ENTRIES)}];`);
    expect(source).not.toContain("_bones");
    expect(onlySurface(behavior.surfaces).surface).toEqual(surface);
  });

  it("reads the previous pose, and has it kept, only where the velocity is used", () => {
    for (const node of ["random-scene-mesh-point", "random-skinned-mesh-point"] as const) {
      const still = artifactsPlacingAt(node, "position");
      expect(fusedVertexSource(still.program)).not.toContain("_previousBones");
      expect(onlySurface(still.program.resources.surfaces).surface.moving).toBeUndefined();
      expect(onlySurface(still.behavior.surfaces).surface.moving).toBeUndefined();

      const moving = artifactsPlacingAt(node, "velocity");
      expect(onlySurface(assembleGpuKernelArtifact(moving.program).surfaces).surface.moving).toBe(
        true,
      );
      expect(onlySurface(moving.behavior.surfaces).surface.moving).toBe(true);
    }
    const skinned = artifactsPlacingAt("random-skinned-mesh-point", "velocity");
    const { binding: uniform } = onlySurface(skinned.program.resources.surfaces);
    expect(fusedVertexSource(skinned.program)).toContain(
      `uniform sampler2D ${uniform}_previousBones;`,
    );
  });

  it("declares the motion of the simulation space only where an emitter-space velocity reads it", () => {
    const declaration = `uniform mat4 ${FX_TRANSFORM_FEEDBACK_SIMULATION_MOTION_UNIFORM};`;
    const source = (output: FXOutput, space: FXSimulationSpace): string =>
      fusedVertexSource(artifactsPlacingAt("random-scene-mesh-point", output, space).program);
    expect(source("velocity", "emitter")).toContain(declaration);
    expect(source("position", "emitter")).not.toContain(declaration);
    expect(source("velocity", "world")).not.toContain(declaration);
  });

  it("computes neither the normal nor the previous pose for the position alone", () => {
    const { program, behavior } = artifactsPlacingAt("random-skinned-mesh-point", "position");
    expect(fusedVertexSource(program)).not.toContain("normalize");
    const spawn = String(behavior.spawn);
    expect(spawn).toContain("_bones");
    expect(spawn).not.toContain("Math.sqrt");
    expect(spawn).not.toContain("previousBones");
  });
});
