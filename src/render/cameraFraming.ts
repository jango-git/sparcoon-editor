/** Camera math shared by the viewport, the captures and the bakes. */

import { type Object3D, type PerspectiveCamera, Vector3 } from "three";

import type { ViewportView } from "../domain/viewportView";

/** The planes a camera draws between, unless what it looks at is closer. */
export const NEAR_PLANE = 0.1;
export const FAR_PLANE = 100;

/** The room left around a framed sphere, as a multiple of the distance that just fits it. */
const FRAMING_MARGIN = 1.3;

export function worldCenter(object: Object3D): Vector3 {
  object.updateWorldMatrix(true, false);
  return object.getWorldPosition(new Vector3());
}

/** The direction from `center` to `camera`. */
export function viewDirection(camera: PerspectiveCamera, center: Vector3): Vector3 {
  const direction = camera.position.clone().sub(center);
  if (direction.lengthSq() < 1e-6) {
    direction.set(0, 2, 7);
  }
  return direction.normalize();
}

/** The distance at which `camera` fits a sphere of `radius`. */
export function fitDistance(camera: PerspectiveCamera, radius: number): number {
  return (radius / Math.tan((camera.fov * Math.PI) / 360)) * FRAMING_MARGIN;
}

/** How many world units a pixel spans at `depth` in a frame of `camera` that is `height` tall. */
export function worldPerPixel(camera: PerspectiveCamera, depth: number, height: number): number {
  return (2 * depth * Math.tan((camera.fov * Math.PI) / 360)) / height;
}

/** Puts `camera` at `view`. */
export function placeCamera(camera: PerspectiveCamera, view: ViewportView): void {
  const target = new Vector3(...view.target);
  camera.position.set(...view.position);
  camera.lookAt(target);
  camera.fov = view.fov;
  camera.near = Math.min(NEAR_PLANE, Math.max(camera.position.distanceTo(target), NEAR_PLANE) / 10);
  camera.far = FAR_PLANE;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}
