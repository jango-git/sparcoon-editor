/**
 * Owns the renderer, scene, camera and frame loop. Each frame ticks every emitter and VFX mesh via
 * `FXWorld.update`, updates the navigation and renders into the opaque,
 * shadow-mapped studio.
 */

import { FXWorld } from "sparcoon";
import type { Vector3 } from "three";
import {
  type Camera,
  Color,
  Fog,
  type Object3D,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Scene,
  Vector2,
  WebGL1Renderer,
  WebGLRenderer,
} from "three";

import { DEFAULT_VIEWPORT_VIEW, type ViewportView } from "../domain/viewportView";
import type { FXGLSLRenderTier } from "../engine/render/compiler/FXRenderCompilers";
import type { PreviewSettings, PreviewSettingsStore } from "../settings/previewSettings";
import { resetRenderBackend } from "../settings/renderBackend";
import type { PreviewViewMode } from "../ui/previewViewMode";
import { imageCanvas } from "../util/imageCanvas";
import { straightPixels } from "../util/premultipliedImage";
import {
  FAR_PLANE,
  fitDistance,
  NEAR_PLANE,
  placeCamera,
  viewDirection,
  worldCenter,
} from "./cameraFraming";
import { compareBlendedItems } from "./drawOrder";
import { EDITOR_GIZMO_LAYER, EDITOR_OVERLAY_LAYER, EDITOR_SCENE_LAYER } from "./editorOverlay";
import { EffectPass, type EffectShot, type EffectShotOptions } from "./effectPass";
import { SceneEnvironment } from "./environment";
import type { DecodedEnvironment } from "./environmentTexture";
import { withHidden, withoutLayers } from "./offscreenPass";
import { OverdrawPass, type OverdrawStats } from "./overdrawPass";
import type { OverdrawCount } from "./overdrawShader";
import { PreviewScene, type PreviewSceneContent } from "./previewScene";
import { SceneDepthPass, type SceneDepthSource } from "./sceneDepthPass";
import type { ParticleOverflow } from "./sceneEmitters";
import { ViewportNavigation } from "./viewportNavigation";
import type { ViewportStage } from "./viewportStage";

/**
 * Builds the renderer. The `baseline` tier forces a real WebGL1 context (`WebGL1Renderer`). If that
 * fails, falls back to the negotiated renderer and resets the stored preference so the next reload
 * does not repeat the failure.
 */
function createSceneRenderer(
  canvas: HTMLCanvasElement,
  renderBackend: FXGLSLRenderTier,
): WebGLRenderer {
  if (renderBackend !== "baseline") {
    return new WebGLRenderer({ canvas, antialias: true });
  }
  try {
    return new WebGL1Renderer({ canvas, antialias: true });
  } catch (error) {
    console.warn(
      "Baseline render backend requested but this browser could not create a WebGL1 context; falling back to the default (standard) backend.",
      error,
    );
    resetRenderBackend();
    return new WebGLRenderer({ canvas, antialias: true });
  }
}

/** Where an offscreen shot is taken from and at what size; the viewport camera is left alone. */
export interface CaptureShot {
  readonly size?: { readonly width: number; readonly height: number };
  /** Where the frame is shot from; omitted, the viewport camera's own view. */
  readonly view?: CaptureView;
}

/** What one {@link SceneCoordinator.measureOverdraw} reports. */
export interface OverdrawMeasure {
  /** Every part drawn together, as the viewport's overdraw view counts them. */
  readonly total: OverdrawStats;
  /** Each part drawn alone, in the order given; a hidden part counts nothing. */
  readonly parts: readonly OverdrawStats[];
}

/** What one {@link SceneCoordinator.capture} renders. */
export interface FrameCaptureOptions extends CaptureShot {
  readonly overlays?: boolean;
  /**
   * Whether the scene around the effect is drawn - what shadows fall on and a Depth Fade fades
   * against. Default: on with the {@link overlays}, off without them. The studio ground drawn
   * without the overlays fades into a solid {@link background} past the point the frame is aimed
   * at, so no edge of the plane shows.
   */
  readonly scene?: boolean;
  /** Replaces the background for this frame (an active HDRI's included); lighting is untouched. */
  readonly background?: Color | "transparent";
}

/**
 * Capture view. `look` places the camera outright. `frame` fits a sphere of `radius` around
 * `object` from the viewport camera's side, with no orbit clamp.
 */
export type CaptureView =
  | {
      readonly kind: "look";
      readonly position: Vector3;
      readonly target: Vector3;
      readonly fov?: number;
    }
  | { readonly kind: "frame"; readonly object: Object3D; readonly radius: number };

/** The viewport taken over by {@link SceneCoordinator.holdViewport}. */
export interface HeldViewport {
  /** The camera the frames are shot from. The caller may aim it anew. */
  readonly camera: PerspectiveCamera;
  /** Shoots the effects alone, with the colors blended as they are on screen. */
  shoot(options: EffectShotOptions): EffectShot;
  /** Gives the viewport back as it was. */
  release(): void;
}

/** The widest frame a held viewport shoots, in pixels. */
const MAX_HELD_WIDTH = 2048;

export class SceneCoordinator {
  public readonly scene = new Scene();
  /** Moves the viewport camera. */
  public readonly navigation: ViewportNavigation;

  private readonly renderer: WebGLRenderer;
  /** What the viewport is drawn from, and the effects sort by. It stands where the navigation of the
   *  viewport or of the stage puts it, or where a bake needs it. */
  private readonly camera: PerspectiveCamera;
  private readonly environment: SceneEnvironment;
  private readonly previewScene: PreviewScene;
  private readonly depthPass: SceneDepthPass;
  private readonly overdrawPass: OverdrawPass;
  private readonly effectPass: EffectPass;
  private stage: ViewportStage | undefined = undefined;
  private leaveStage: (() => void) | undefined = undefined;
  private viewMode: PreviewViewMode = "shaded";
  private pointer: { x: number; y: number } | undefined = undefined;
  private reportOverdraw: ((layers: number | undefined) => void) | undefined = undefined;
  private readonly settings: PreviewSettingsStore;
  private activeEnvironment: DecodedEnvironment | undefined;
  private readonly resizeObserver: ResizeObserver;
  private previousTimestamp: number | undefined;
  private running = false;
  private held = false;
  private frameHandle: number | undefined;
  // FPS is a running average over a short window. These fields accumulate it.
  private statsFrames = 0;
  private statsElapsed = 0;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly container: HTMLElement,
    settings: PreviewSettingsStore,
    renderBackend: FXGLSLRenderTier,
    // The transport gates the simulation clock. A stopped or paused timeline freezes emitters.
    private readonly isSimulating: () => boolean = () => true,
    private readonly onStats?: (
      fps: number,
      particles: number,
      overflow?: ParticleOverflow,
    ) => void,
  ) {
    this.renderer = createSceneRenderer(canvas, renderBackend);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setTransparentSort(compareBlendedItems);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.depthPass = new SceneDepthPass(this.renderer, this.scene);
    this.overdrawPass = new OverdrawPass(this.renderer, this.scene);
    this.effectPass = new EffectPass(this.renderer, this.scene, this.depthPass);

    this.camera = new PerspectiveCamera(DEFAULT_VIEWPORT_VIEW.fov, 1, NEAR_PLANE, FAR_PLANE);
    // A clean capture switches the furniture layer off.
    this.camera.layers.enable(EDITOR_OVERLAY_LAYER);
    this.camera.layers.enable(EDITOR_SCENE_LAYER);

    this.navigation = new ViewportNavigation(container);
    this.navigation.onViewChange(() => this.followNavigation());
    this.followNavigation();

    container.addEventListener("pointermove", (event) => this.trackPointer(event));
    container.addEventListener("pointerleave", () => {
      this.pointer = undefined;
    });

    this.settings = settings;
    this.previewScene = new PreviewScene(this.scene);
    this.environment = new SceneEnvironment(
      this.scene,
      settings.get(),
      this.activeEnvironment,
      this.renderer,
    );
    this.applyViewLayers(settings.get());
    settings.subscribe((next) => {
      this.environment.apply(next, this.activeEnvironment);
      this.applyViewLayers(next);
    });

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    // Hidden tabs still fire throttled rAF callbacks, and the first frame after returning would
    // simulate one huge step. Halt the loop while hidden and restart with a fresh timestamp anchor.
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
  }

  /** Whether a bake holds the viewport, so a frame captured now is not of the live preview. */
  public get isHeld(): boolean {
    return this.held;
  }

  /** The element the viewport is shown in. */
  private get host(): HTMLElement {
    return this.stage?.host ?? this.container;
  }

  public getCamera(): PerspectiveCamera {
    return this.camera;
  }

  public getRenderer(): WebGLRenderer {
    return this.renderer;
  }

  /** `callback` runs after every simulation step, so before the frame that shows it. */
  public setAfterAdvance(callback: () => void): void {
    this.afterAdvance = callback;
  }

  public setAfterRender(callback: () => void): void {
    this.afterRender = callback;
  }

  public setParticleCountSource(source: () => number): void {
    this.getParticleCount = source;
  }

  public setSceneDepthSource(source: SceneDepthSource): void {
    this.depthPass.source = source;
    this.overdrawPass.source = source;
  }

  /**
   * Switches the viewport between the shaded frame and the overdraw view. Captures are always
   * shaded.
   */
  public setViewMode(mode: PreviewViewMode): void {
    this.viewMode = mode;
    if (mode === "shaded") {
      this.overdrawPass.release();
    }
    this.renderViewport();
  }

  public setOverdrawReadout(report: (layers: number | undefined) => void): void {
    this.reportOverdraw = report;
  }

  public setParticleOverflowSource(source: () => ParticleOverflow | undefined): void {
    this.getParticleOverflow = source;
  }

  /** Sets the active environment textures, or `undefined` for manual lighting. */
  public setActiveEnvironment(environment: DecodedEnvironment | undefined): void {
    this.activeEnvironment = environment;
    this.environment.apply(this.settings.get(), environment);
  }

  /** Sets what the scene around the effect shows. */
  public setPreviewScene(content: PreviewSceneContent): void {
    this.previewScene.show(content);
  }

  /**
   * Advances every emitter and VFX mesh by `deltaSeconds`, then what follows them. The only place
   * the simulation clock steps, for the frame loop and for offline capture.
   */
  public advance(deltaSeconds: number): void {
    FXWorld.update(deltaSeconds);
    this.afterAdvance();
  }

  /** Shows the viewport on `stage`, or back in its own panel without one. */
  public setStage(stage: ViewportStage | undefined): void {
    this.leaveStage?.();
    this.resizeObserver.unobserve(this.host);
    this.stage = stage;
    this.leaveStage = stage?.navigation.onViewChange(() => this.followNavigation());
    this.host.prepend(this.renderer.domElement);
    this.resizeObserver.observe(this.host);
    this.followNavigation();
    this.resize();
  }

  /**
   * Stops the frame loop and puts the viewport camera itself at `view`, drawing `height` pixels
   * tall in the viewport's proportions. The effects sort by that camera and read its depth, so a
   * replay under it is what a game seeing them from there would show. The caller steps the
   * simulation, and releases the viewport when done.
   * @throws When the viewport is held already.
   */
  public holdViewport(view: ViewportView, height: number): HeldViewport {
    if (this.held) {
      throw new Error("SceneCoordinator.holdViewport: the viewport is held already");
    }
    this.held = true;
    placeCamera(this.camera, view);
    const wasRunning = this.running;
    const pixelRatio = this.renderer.getPixelRatio();
    this.stopLoop();

    const { clientWidth, clientHeight } = this.host;
    const aspect = clientWidth > 0 && clientHeight > 0 ? clientWidth / clientHeight : 1;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(Math.min(MAX_HELD_WIDTH, Math.round(height * aspect)), height, false);
    const drawn = this.renderer.getDrawingBufferSize(new Vector2());
    this.camera.aspect = drawn.x / drawn.y;
    this.camera.updateProjectionMatrix();
    this.depthPass.update(this.camera);

    return {
      camera: this.camera,
      shoot: (options) => this.effectPass.shoot(this.camera, options),
      release: (): void => {
        this.held = false;
        this.followNavigation();
        this.effectPass.releaseTarget();
        this.renderer.setPixelRatio(pixelRatio);
        this.resize();
        if (wasRunning) {
          this.start();
        }
      },
    };
  }

  /**
   * Renders once and returns a 2D-canvas copy, copied in the same task because the drawing buffer
   * is not preserved. Options changed for the shot are restored and the view repainted. The copy
   * has the drawing buffer's real size, which a GPU limit may clamp below the request.
   */
  public capture(options: FrameCaptureOptions = {}): HTMLCanvasElement {
    return this.shoot(options, (camera, target) => this.captureFrom(camera, target, options));
  }

  /**
   * Counts overdraw for `shot`, all parts together and then each of `parts` alone. Part counts sum
   * to the total wherever no pixel reaches 255.
   */
  public measureOverdraw(
    count: OverdrawCount,
    shot: CaptureShot,
    parts: readonly Object3D[],
  ): OverdrawMeasure {
    return this.shoot(shot, (camera) => {
      this.depthPass.update(camera);
      const total = this.overdrawPass.measure(camera, count);
      return {
        total,
        parts: parts.map((part) =>
          withHidden(
            parts.filter((other) => other !== part),
            () => this.overdrawPass.measure(camera, count),
          ),
        ),
      };
    });
  }

  public start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.frameHandle = requestAnimationFrame((timestamp) => this.frame(timestamp));
  }

  public destroy(): void {
    this.stopLoop();
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    this.resizeObserver.disconnect();
    this.leaveStage?.();
    this.navigation.dispose();
    this.environment.destroy();
    this.previewScene.destroy();
    this.depthPass.dispose();
    this.overdrawPass.dispose();
    this.effectPass.dispose();
    this.renderer.dispose();
  }

  private stopLoop(): void {
    this.running = false;
    this.previousTimestamp = undefined;
    if (this.frameHandle !== undefined) {
      cancelAnimationFrame(this.frameHandle);
      this.frameHandle = undefined;
    }
  }

  // Alive particle count across the scene, 0 until wired.
  private getParticleCount: () => number = () => 0;
  // Births lost to full emitters, sampled alongside the particle count; `undefined` = unknown.
  private getParticleOverflow: () => ParticleOverflow | undefined = () => undefined;
  private afterAdvance: () => void = () => undefined;
  private afterRender: () => void = () => undefined;

  private followNavigation(): void {
    if (!this.held) {
      placeCamera(this.camera, (this.stage?.navigation ?? this.navigation).getView());
    }
  }

  private applyViewLayers(settings: PreviewSettings): void {
    if (settings.gizmos) {
      this.camera.layers.enable(EDITOR_GIZMO_LAYER);
    } else {
      this.camera.layers.disable(EDITOR_GIZMO_LAYER);
    }
  }

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden) {
      if (this.frameHandle !== undefined) {
        cancelAnimationFrame(this.frameHandle);
        this.frameHandle = undefined;
      }
      return;
    }
    if (this.running && this.frameHandle === undefined) {
      this.previousTimestamp = undefined;
      this.frameHandle = requestAnimationFrame((timestamp) => this.frame(timestamp));
    }
  };

  private frame(timestamp: number): void {
    if (!this.running) {
      return;
    }
    const deltaSeconds =
      this.previousTimestamp === undefined ? 0 : (timestamp - this.previousTimestamp) / 1000;
    this.previousTimestamp = timestamp;
    this.reportFps(deltaSeconds);

    this.advance(this.isSimulating() ? deltaSeconds : 0);
    (this.stage?.navigation ?? this.navigation).update();
    this.renderViewport();
    this.afterRender();
    this.frameHandle = requestAnimationFrame((next) => this.frame(next));
  }

  /**
   * Reports average FPS about twice a second. Zero deltas (the first frame included) are skipped.
   */
  private reportFps(deltaSeconds: number): void {
    if (this.onStats === undefined || deltaSeconds <= 0) {
      return;
    }
    this.statsFrames += 1;
    this.statsElapsed += deltaSeconds;
    if (this.statsElapsed >= 0.5) {
      this.onStats(
        this.statsFrames / this.statsElapsed,
        this.getParticleCount(),
        this.getParticleOverflow(),
      );
      this.statsFrames = 0;
      this.statsElapsed = 0;
    }
  }

  private shoot<T>(shot: CaptureShot, draw: (camera: PerspectiveCamera, target: Vector3) => T): T {
    const { size, view } = shot;
    const pixelRatio = this.renderer.getPixelRatio();
    const viewportSize = this.renderer.getSize(new Vector2());
    const camera = this.camera.clone();
    placeCamera(camera, this.navigation.getView());
    try {
      if (size !== undefined) {
        this.renderer.setPixelRatio(1);
        this.renderer.setSize(size.width, size.height, false);
        camera.aspect = size.width / size.height;
      }
      const target = view === undefined ? this.navigation.target : aimCaptureCamera(camera, view);
      camera.updateProjectionMatrix();
      return draw(camera, target);
    } finally {
      if (size !== undefined) {
        this.renderer.setPixelRatio(pixelRatio);
        this.renderer.setSize(viewportSize.x, viewportSize.y, false);
      }
      this.renderViewport();
    }
  }

  private captureFrom(
    camera: PerspectiveCamera,
    target: Vector3,
    options: FrameCaptureOptions,
  ): HTMLCanvasElement {
    const { overlays = true, background } = options;
    const drawScene = options.scene ?? overlays;
    const viewportBackground = this.scene.background;
    const viewportFog = this.scene.fog;
    try {
      if (!overlays) {
        camera.layers.disable(EDITOR_OVERLAY_LAYER);
        camera.layers.disable(EDITOR_GIZMO_LAYER);
      }
      if (drawScene) {
        camera.layers.enable(EDITOR_SCENE_LAYER);
      } else {
        camera.layers.disable(EDITOR_SCENE_LAYER);
      }
      if (background === "transparent") {
        const image = this.effectPass.drawTransparent(camera);
        return imageCanvas(image.width, image.height, straightPixels(image));
      }
      if (background !== undefined) {
        this.scene.background = background;
      }
      if (drawScene && this.previewScene.showsStudio && !overlays && background instanceof Color) {
        // Clear of the effect round the target, gone into the background well before the edge.
        const distance = camera.position.distanceTo(target);
        this.scene.fog = new Fog(
          background,
          distance * GROUND_FADE_START,
          distance * GROUND_FADE_END,
        );
      }
      this.renderFrom(camera);
      const canvas = this.renderer.domElement;
      return copyCanvas(canvas, canvas.width, canvas.height);
    } finally {
      this.scene.background = viewportBackground;
      this.scene.fog = viewportFog;
    }
  }

  private renderFrom(camera: Camera): void {
    this.depthPass.update(camera);
    this.renderer.render(this.scene, camera);
  }

  private renderViewport(): void {
    if (this.stage !== undefined) {
      const unseen = [EDITOR_GIZMO_LAYER, ...(this.stage.showsScene() ? [] : [EDITOR_SCENE_LAYER])];
      withHidden(this.stage.hidden(), () =>
        withoutLayers(this.camera, unseen, () => this.renderFrom(this.camera)),
      );
      return;
    }
    if (this.viewMode === "shaded") {
      this.renderFrom(this.camera);
      return;
    }
    this.depthPass.update(this.camera);
    this.overdrawPass.render(this.camera, this.viewMode);
    if (this.reportOverdraw !== undefined) {
      const pointer = this.pointer;
      this.reportOverdraw(
        pointer === undefined ? undefined : this.overdrawPass.countAt(pointer.x, pointer.y),
      );
    }
  }

  private trackPointer(event: PointerEvent): void {
    const canvas = this.renderer.domElement;
    const bounds = canvas.getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) {
      return;
    }
    this.pointer = {
      x: ((event.clientX - bounds.left) * canvas.width) / bounds.width,
      y: ((event.clientY - bounds.top) * canvas.height) / bounds.height,
    };
  }

  private resize(): void {
    if (this.held) {
      return;
    }
    const { clientWidth: width, clientHeight: height } = this.host;
    if (width === 0 || height === 0) {
      return;
    }
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    // Paint immediately: a ResizeObserver can fire while the rAF loop is throttled (a background
    // tab, or before start()), which would otherwise leave the canvas stretched until the next tick.
    this.renderViewport();
  }
}

const MIN_CAPTURE_NEAR = 1e-4;

/** Where a clean frame's ground starts and ends fading into its background, as multiples of the
 *  camera's distance to what it is aimed at. */
const GROUND_FADE_START = 1.2;
const GROUND_FADE_END = 2.4;

/**
 * Aims `camera` along `view`, pulling the near plane in for a close shot (the fixed near plane
 * would clip a small object). Returns the aim point.
 */
function aimCaptureCamera(camera: PerspectiveCamera, view: CaptureView): Vector3 {
  let target: Vector3;
  if (view.kind === "look") {
    if (view.fov !== undefined) {
      camera.fov = view.fov;
    }
    camera.position.copy(view.position);
    target = view.target;
  } else {
    target = worldCenter(view.object);
    camera.position
      .copy(target)
      .addScaledVector(viewDirection(camera, target), fitDistance(camera, view.radius));
  }
  camera.lookAt(target);
  camera.near = Math.min(
    camera.near,
    Math.max(MIN_CAPTURE_NEAR, camera.position.distanceTo(target) / 100),
  );
  return target;
}

function copyCanvas(source: HTMLCanvasElement, width: number, height: number): HTMLCanvasElement {
  const copy = document.createElement("canvas");
  copy.width = width;
  copy.height = height;
  copy.getContext("2d")?.drawImage(source, 0, 0, width, height);
  return copy;
}
