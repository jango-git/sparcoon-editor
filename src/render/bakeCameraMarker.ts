/**
 * Marks the camera of the sprite sheet bake in the viewport: a wireframe pyramid opening the way it
 * looks, a triangle over its top edge, and a line to what it looks at.
 */

import {
  BufferGeometry,
  Float32BufferAttribute,
  LineBasicMaterial,
  LineSegments,
  type Scene,
  Vector3,
} from "three";

import type { ViewportView } from "../domain/viewportView";
import { markEditorGizmo } from "./editorOverlay";

const COLOR = 0xc08cf0;
/** Half the height and half the width of the pyramid's base, in world units. */
const HALF_HEIGHT = 0.18;
const HALF_WIDTH = 0.24;
/** The pyramid is as long as the field of view makes it, within these. */
const LENGTH_RANGE = { min: 0.12, max: 0.6 } as const;
/** How close the viewport camera comes before the marker would only be in its way. */
const HIDDEN_WITHIN = 0.8;

export class BakeCameraMarker {
  private readonly pyramid: LineSegments;
  private readonly aim: LineSegments;
  private view: ViewportView | undefined = undefined;
  private readonly eye = new Vector3();

  constructor(scene: Scene) {
    const material = new LineBasicMaterial({ color: COLOR, toneMapped: false });
    this.pyramid = new LineSegments(new BufferGeometry(), material);
    this.pyramid.name = "BakeCameraGizmo";
    this.aim = new LineSegments(
      new BufferGeometry(),
      new LineBasicMaterial({ color: COLOR, toneMapped: false, transparent: true, opacity: 0.4 }),
    );
    this.pyramid.add(this.aim);
    markEditorGizmo(this.pyramid);
    scene.add(this.pyramid);
    this.show(undefined);
  }

  /** Marks the camera at `view`, or nothing. */
  public show(view: ViewportView | undefined): void {
    if (view !== undefined && view !== this.view) {
      const target = new Vector3(...view.target);
      this.pyramid.position.set(...view.position);
      /* An object looks along +Z, where a camera looks along -Z. */
      this.pyramid.lookAt(target);
      setSegments(this.pyramid, pyramidSegments(view.fov));
      setSegments(this.aim, [0, 0, 0, 0, 0, this.pyramid.position.distanceTo(target)]);
    }
    this.view = view;
    this.updateVisibility();
  }

  /** Hides the marker while the viewport camera, at `eye`, is right at it. */
  public setEye(eye: readonly [number, number, number]): void {
    this.eye.set(...eye);
    this.updateVisibility();
  }

  private updateVisibility(): void {
    this.pyramid.visible =
      this.view !== undefined && this.eye.distanceTo(this.pyramid.position) > HIDDEN_WITHIN;
  }
}

function pyramidSegments(fov: number): number[] {
  const { min, max } = LENGTH_RANGE;
  const length = Math.min(Math.max(HALF_HEIGHT / Math.tan((fov * Math.PI) / 360), min), max);
  const corners = [
    [-HALF_WIDTH, -HALF_HEIGHT],
    [HALF_WIDTH, -HALF_HEIGHT],
    [HALF_WIDTH, HALF_HEIGHT],
    [-HALF_WIDTH, HALF_HEIGHT],
  ].map(([x, y]) => [x, y, length] as number[]);
  const roof = [
    [-HALF_WIDTH / 2, HALF_HEIGHT * 1.15, length],
    [HALF_WIDTH / 2, HALF_HEIGHT * 1.15, length],
    [0, HALF_HEIGHT * 1.7, length],
  ];
  return [
    ...corners.flatMap((corner) => [0, 0, 0, ...corner]),
    ...outline(corners),
    ...outline(roof),
  ];
}

/** The segments of the closed line through `points`. */
function outline(points: readonly (readonly number[])[]): number[] {
  return points.flatMap((point, index) => [
    ...point,
    ...(points[(index + 1) % points.length] as readonly number[]),
  ]);
}

function setSegments(lines: LineSegments, positions: readonly number[]): void {
  lines.geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  lines.geometry.computeBoundingSphere();
}
