/** Where the crop of a sprite sheet lies in the world, for a plane that shows it at its true size. */

import { type PerspectiveCamera, Vector3 } from "three";

import type { PixelBox } from "../util/pixelBox";
import { worldPerPixel } from "./cameraFraming";

export interface SpriteSheetPlacement {
  /** The width and height of the plane, in world units. */
  readonly planeSize: readonly [number, number];
  /** From the effect's origin to the plane's center, in world units. */
  readonly offset: readonly [number, number, number];
}

/**
 * The placement of `crop`, in pixels of a frame `width` x `height` shot by `camera`, on the plane
 * through `origin` that faces the camera. `undefined` when `origin` is not in front of the camera.
 */
export function spriteSheetPlacement(
  camera: PerspectiveCamera,
  crop: PixelBox,
  width: number,
  height: number,
  origin: Vector3,
): SpriteSheetPlacement | undefined {
  const right = new Vector3();
  const up = new Vector3();
  const backward = new Vector3();
  camera.updateMatrixWorld();
  camera.matrixWorld.extractBasis(right, up, backward);
  const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld);
  const depth = -backward.dot(origin.clone().sub(eye));
  if (depth <= 0) {
    return undefined;
  }
  const unitsPerPixel = worldPerPixel(camera, depth, height);
  const center = eye
    .addScaledVector(backward, -depth)
    .addScaledVector(right, (crop.left + crop.width / 2 - width / 2) * unitsPerPixel)
    .addScaledVector(up, (height / 2 - crop.top - crop.height / 2) * unitsPerPixel);
  return {
    planeSize: [crop.width * unitsPerPixel, crop.height * unitsPerPixel],
    offset: center.sub(origin).toArray(),
  };
}
