/**
 * Moves a camera of its own: orbit, pan and zoom by mouse or touchpad, placing it at a view and
 * framing an object. What is drawn from it is up to the coordinator.
 */

import { Ferrsign1, Ferrsign2 } from "ferrsign";
import { type Object3D, PerspectiveCamera, Vector3 } from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import { DEFAULT_VIEWPORT_VIEW, type ViewportView } from "../domain/viewportView";
import { WheelDirectionLock } from "../util/wheelDirectionLock";
import { fitDistance, viewDirection, worldCenter, worldPerPixel } from "./cameraFraming";

/** How close and how far a camera may be to its target, and how low it may go around it. */
export interface OrbitLimits {
  readonly minDistance: number;
  readonly maxDistance: number;
  /** The greatest angle from straight above the target, in radians. */
  readonly maxPolarAngle: number;
}

/** The viewport's, which keep the camera above the floor. */
const VIEWPORT_LIMITS: OrbitLimits = {
  minDistance: 2,
  maxDistance: 50,
  maxPolarAngle: Math.PI * 0.495,
};

/** The least time without the wheel turning that ends a zoom, in milliseconds. */
const WHEEL_REST = 300;

export class ViewportNavigation {
  private readonly camera = new PerspectiveCamera(DEFAULT_VIEWPORT_VIEW.fov);
  private readonly controls: OrbitControls;
  private readonly viewChanged = new Ferrsign1<ViewportView>();
  private readonly movedByUser = new Ferrsign2<ViewportView, boolean>();
  /** Whether a pointer drag is moving the camera, and whether it has moved it yet. */
  private drag: { hasMoved: boolean } | undefined = undefined;
  /** Runs out once the wheel rests. */
  private wheelTimer: ReturnType<typeof setTimeout> | undefined = undefined;
  // `onWheel` owns wheel zoom in both modes, so OrbitControls wheel zoom stays off. Touchpad pans
  // and pinch-zooms, mouse dollies.
  private touchpad = false;
  /** Guards mouse-mode wheel-dolly against a spurious single-notch direction flip. */
  private readonly wheelDirection = new WheelDirectionLock();

  constructor(
    private readonly container: HTMLElement,
    limits: OrbitLimits = VIEWPORT_LIMITS,
  ) {
    this.camera.position.set(...DEFAULT_VIEWPORT_VIEW.position);
    // Damping off, so the camera stops with the pointer.
    // Bound to the container so drags over overlays still orbit.
    this.controls = new OrbitControls(this.camera, container);
    this.controls.target.set(...DEFAULT_VIEWPORT_VIEW.target);
    this.controls.enableDamping = false;
    this.controls.minDistance = limits.minDistance;
    this.controls.maxDistance = limits.maxDistance;
    this.controls.maxPolarAngle = limits.maxPolarAngle;
    this.controls.enableZoom = false;
    this.controls.update();
    this.controls.addEventListener("change", () => this.onChange());
    this.controls.addEventListener("start", () => {
      this.drag = { hasMoved: false };
    });
    this.controls.addEventListener("end", () => this.endDrag());
    container.addEventListener("wheel", this.onWheel, { passive: false });
  }

  /** The point the camera orbits and looks at. */
  public get target(): Vector3 {
    return this.controls.target;
  }

  public get isTouchpad(): boolean {
    return this.touchpad;
  }

  /** Applies the pointer's moves since the last frame. */
  public update(): void {
    this.controls.update();
  }

  public setEnabled(enabled: boolean): void {
    this.controls.enabled = enabled;
  }

  /**
   * Switches navigation between mouse and touchpad. In touchpad mode two-finger scroll pans and
   * Ctrl+wheel zooms. In mouse mode the wheel dollies.
   */
  public setTouchpad(enabled: boolean): void {
    this.touchpad = enabled;
  }

  public getView(): ViewportView {
    return {
      position: this.camera.position.toArray(),
      target: this.controls.target.toArray(),
      fov: this.camera.fov,
    };
  }

  /**
   * Places the camera at `position`, orbiting and looking at `target`, held to the orbit's
   * distance and height limits. The vertical `fov` (degrees) changes only when given.
   */
  public setView(view: Omit<ViewportView, "fov"> & { readonly fov?: number }): void {
    this.controls.target.set(...view.target);
    this.camera.position.set(...view.position);
    if (view.fov !== undefined) {
      this.camera.fov = view.fov;
      this.camera.updateProjectionMatrix();
    }
    this.controls.update();
    this.viewChanged.emit(this.getView());
  }

  /** Calls `listener` with the view whenever the camera moves or its fov changes. */
  public onViewChange(listener: (view: ViewportView) => void): () => void {
    return this.viewChanged.on(listener);
  }

  /**
   * Calls `listener` with the view as the pointer or the wheel moves the camera, and a last time
   * with `isOver` once the move ends.
   */
  public onUserMove(listener: (view: ViewportView, isOver: boolean) => void): () => void {
    return this.movedByUser.on(listener);
  }

  /**
   * Aims the orbit target at the object's world origin and dollies along the view direction to fit
   * a sphere of `radius`, within the distance limits.
   */
  public focusOn(object: Object3D, radius: number): void {
    const center = worldCenter(object);
    this.controls.target.copy(center);
    const distance = Math.min(
      Math.max(fitDistance(this.camera, radius), this.controls.minDistance),
      this.controls.maxDistance,
    );
    this.camera.position.copy(center).addScaledVector(viewDirection(this.camera, center), distance);
    this.controls.update();
  }

  public dispose(): void {
    clearTimeout(this.wheelTimer);
    this.container.removeEventListener("wheel", this.onWheel);
    this.controls.dispose();
  }

  private onChange(): void {
    const view = this.getView();
    this.viewChanged.emit(view);
    if (this.drag !== undefined) {
      this.drag.hasMoved = true;
      this.movedByUser.emit(view, false);
    }
  }

  private endDrag(): void {
    const hasMoved = this.drag?.hasMoved === true;
    this.drag = undefined;
    if (hasMoved) {
      this.movedByUser.emit(this.getView(), true);
    }
  }

  private readonly onWheel = (event: WheelEvent): void => {
    if (!this.controls.enabled) {
      return;
    }
    event.preventDefault();
    if (!this.touchpad) {
      // Mouse mode: a stray reverse notch is forced back to the run's direction before it dollies,
      // so a jittery wheel can't flip zoom-in to zoom-out mid-gesture.
      const deltaY = this.wheelDirection.resolve(event.deltaY, event.timeStamp);
      this.dollyBy(deltaY < 0 ? 1 / 1.1 : 1.1);
    } else if (event.ctrlKey) {
      this.dollyBy(Math.exp(event.deltaY * 0.01));
    } else {
      this.panByPixels(event.deltaX, event.deltaY);
    }
    this.movedByUser.emit(this.getView(), false);
    clearTimeout(this.wheelTimer);
    this.wheelTimer = setTimeout(() => this.movedByUser.emit(this.getView(), true), WHEEL_REST);
  };

  private dollyBy(scale: number): void {
    const offset = this.camera.position.clone().sub(this.controls.target);
    const distance = Math.min(
      Math.max(offset.length() * scale, this.controls.minDistance),
      this.controls.maxDistance,
    );
    offset.setLength(distance);
    this.camera.position.copy(this.controls.target).add(offset);
    this.controls.update();
  }

  /**
   * Pans the camera and orbit target across the view plane by a pixel delta, scaled to track the
   * cursor at the current distance.
   */
  private panByPixels(deltaX: number, deltaY: number): void {
    const distance = this.camera.position.distanceTo(this.controls.target);
    const height = this.container.clientHeight || 1;
    const scale = worldPerPixel(this.camera, distance, height);
    const right = new Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = new Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const move = right.multiplyScalar(deltaX * scale).add(up.multiplyScalar(-deltaY * scale));
    this.camera.position.add(move);
    this.controls.target.add(move);
    this.controls.update();
  }
}
