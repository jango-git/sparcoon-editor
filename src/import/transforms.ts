/**
 * Transforms of the import's model as three.js matrices and back, for composing a system's place
 * from the transforms above it.
 */

import { Matrix4, Quaternion as ThreeQuaternion, Vector3 as ThreeVector3 } from "three";

import type { Transform } from "./particleModel";

export function matrixOf(transform: Transform): Matrix4 {
  return new Matrix4().compose(
    new ThreeVector3(...transform.position),
    new ThreeQuaternion(...transform.rotation),
    new ThreeVector3(...transform.scale),
  );
}

/**
 * The matrix of a node with `local` transform under the node of matrix `parent`, relative to the
 * effect's root. The root, without a parent, keeps its rotation and scale but not its position,
 * so that the effect sits at its own origin.
 */
export function matrixUnder(parent: Matrix4 | undefined, local: Transform): Matrix4 {
  return parent === undefined
    ? matrixOf({ ...local, position: [0, 0, 0] })
    : parent.clone().multiply(matrixOf(local));
}

export function transformOfMatrix(matrix: Matrix4): Transform {
  const position = new ThreeVector3();
  const rotation = new ThreeQuaternion();
  const scale = new ThreeVector3();
  matrix.decompose(position, rotation, scale);
  return {
    position: [position.x, position.y, position.z],
    rotation: [rotation.x, rotation.y, rotation.z, rotation.w],
    scale: [scale.x, scale.y, scale.z],
  };
}
