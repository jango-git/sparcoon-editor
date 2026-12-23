/**
 * Finds where the bake's camera sees the whole effect from the side it looks from. The timeline is
 * replayed, and at each frame of the sheet the effect is shot along the camera's axis and across it,
 * which gives the box it takes in the world.
 */

import { Matrix4, PerspectiveCamera, Vector3 } from "three";

import { type CameraBox, cameraFit, realSpan, type Span } from "../domain/cameraFit";
import type { SpriteSheetSettings } from "../domain/spriteSheet";
import { drawnBox, touchesFrameEdge } from "../domain/spriteSheetFrames";
import type { ViewportView } from "../domain/viewportView";
import { type FitBakeCamera, SpriteSheetBakeError } from "../model/spriteSheetBake";
import { BAKE_CAMERA_LIMITS } from "./bakeStage";
import { placeCamera } from "./cameraFraming";
import type { FrameSet, PreviewTakeover } from "./previewTakeover";

/** The height the frames are shot at, in pixels. */
const FRAME_HEIGHT = 384;
/** How far from the effect's origin it is looked for, in world units. */
const FARTHEST = 64;
const CLOSEST = 0.5;
/** How many times farther than what it frames the measuring camera stands. */
const REMOTENESS = 8;
/** The room left around what a wide shot found, for the close one after it. */
const ROOM = 1.25;

/** The directions to the right of a camera, up from it and back towards it. */
interface Axes {
  readonly right: Vector3;
  readonly up: Vector3;
  readonly backward: Vector3;
}

/** What a shot shows, on the plane through the effect's origin, in world units from it. */
interface Outline {
  readonly right: Span;
  readonly up: Span;
  /** How far from the origin it was shot. */
  readonly distance: number;
}

export function createBakeCameraFitter(takeover: PreviewTakeover): FitBakeCamera {
  return (settings, { signal: stop, onProgress } = {}) =>
    takeover.run(async (signal) => {
      const measure = new EffectMeasure(settings);
      const { frames, camera, origin } = await takeover.shootFrames(
        settings,
        FRAME_HEIGHT,
        { signal, onProgress },
        (set) => measure.take(set),
      );
      const boxes = frames.filter((box): box is CameraBox => box !== undefined);
      if (boxes.length === 0) {
        throw new SpriteSheetBakeError("empty");
      }
      return fittedView(settings.camera, measure.front, origin, boxes, camera.aspect);
    }, stop);
}

function fittedView(
  { fov }: ViewportView,
  { right, up, backward }: Axes,
  origin: Vector3,
  boxes: readonly CameraBox[],
  aspect: number,
): ViewportView {
  const halfHeight = Math.tan((fov * Math.PI) / 360);
  const { target, distance } = cameraFit(boxes, halfHeight * aspect, halfHeight);
  const { minDistance, maxDistance } = BAKE_CAMERA_LIMITS;
  const center = origin
    .clone()
    .addScaledVector(right, target.right)
    .addScaledVector(up, target.up)
    .addScaledVector(backward, target.backward);
  const position = center
    .clone()
    .addScaledVector(backward, Math.min(Math.max(distance, minDistance), maxDistance));
  return { position: position.toArray(), target: center.toArray(), fov };
}

/** Measures the effect as it stands at a moment of the replay. */
class EffectMeasure {
  /** The axes of the bake's camera. */
  public readonly front: Axes;

  /** The axes of a camera to the right of it, looking across what it sees. */
  private readonly side: Axes;
  /** What the last close shot framed. The next one frames no less. */
  private radius = CLOSEST;

  constructor(private readonly settings: SpriteSheetSettings) {
    this.front = axesOf(settings.camera);
    const { right, up, backward } = this.front;
    this.side = { right: backward.clone().negate(), up, backward: right };
  }

  /** The box of all that is drawn now, or `undefined` when nothing is. */
  public take(set: FrameSet): CameraBox | undefined {
    const { cutByScene } = this.settings;
    const front = this.outline(set, this.front, cutByScene);
    if (front === undefined) {
      return undefined;
    }
    /* The scene may hide from the side what the bake's camera sees. */
    const side = this.outline(set, this.side, false) ?? front;
    const backward = realSpan([-side.right[1], -side.right[0]], front.right, side.distance);
    return {
      right: realSpan(front.right, backward, front.distance),
      up: realSpan(front.up, backward, front.distance),
      backward,
    };
  }

  /** What is drawn as seen along `axes`: found in a wide shot, then measured in a close one. */
  private outline(set: FrameSet, axes: Axes, cutByScene: boolean): Outline | undefined {
    const found = this.shoot(set, axes, cutByScene, FARTHEST).outline;
    if (found !== undefined) {
      const reach = Math.max(...[...found.right, ...found.up].map(Math.abs));
      this.radius = Math.min(FARTHEST, Math.max(this.radius, reach * ROOM));
    }
    for (;;) {
      const { outline, isCut } = this.shoot(set, axes, cutByScene, this.radius);
      if (!isCut || this.radius >= FARTHEST) {
        return outline ?? found;
      }
      this.radius = Math.min(FARTHEST, this.radius * 2);
    }
  }

  private shoot(
    { viewport, leftOut, origin }: FrameSet,
    axes: Axes,
    cutByScene: boolean,
    radius: number,
  ): { readonly outline: Outline | undefined; readonly isCut: boolean } {
    const { camera } = viewport;
    const distance = radius * REMOTENESS;
    aim(camera, axes, origin, distance);
    const { color } = viewport.shoot({ leftOut, cutByScene, normals: false });
    const { width, height } = color;
    const box = drawnBox(color);
    if (box.width === 0) {
      return { outline: undefined, isCut: false };
    }
    const unitsPerPixel = (2 * radius) / height;
    const left = (box.left - width / 2) * unitsPerPixel;
    const top = (height / 2 - box.top) * unitsPerPixel;
    return {
      outline: {
        right: [left, left + box.width * unitsPerPixel],
        up: [top - box.height * unitsPerPixel, top],
        distance,
      },
      isCut: touchesFrameEdge({ box, width, height }),
    };
  }
}

function axesOf(view: ViewportView): Axes {
  const camera = new PerspectiveCamera();
  placeCamera(camera, view);
  const right = new Vector3();
  const up = new Vector3();
  const backward = new Vector3();
  camera.matrixWorld.extractBasis(right, up, backward);
  return { right, up, backward };
}

/** Puts `camera` on `axes` `distance` away from `center`, to frame a share of that around it. */
function aim(
  camera: PerspectiveCamera,
  { right, up, backward }: Axes,
  center: Vector3,
  distance: number,
): void {
  camera.position.copy(center).addScaledVector(backward, distance);
  camera.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(right, up, backward));
  camera.fov = (Math.atan(1 / REMOTENESS) * 360) / Math.PI;
  camera.near = distance / 100;
  camera.far = distance * 3;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}
