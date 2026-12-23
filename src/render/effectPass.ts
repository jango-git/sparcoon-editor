/** Draws over full transparency and reads the frame back, with the colors blended as on screen. */

import {
  Color,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
  type ShaderMaterial,
  Vector2,
  type WebGLRenderer,
} from "three";

import { type FineImage, fineImage, type PremultipliedImage } from "../util/premultipliedImage";
import { EDITOR_SCENE_LAYER } from "./editorOverlay";
import { HalfFloatFrame } from "./halfFloatFrame";
import { type LightingPart, lightingPartShader } from "./lightingShader";
import { materialVariant, MaterialVariants } from "./materialVariants";
import { FURNITURE_LAYERS, StudioDepth, withHidden, withoutLayers } from "./offscreenPass";
import type { SceneDepthPass } from "./sceneDepthPass";

/** What {@link EffectPass.shoot} draws and how. */
export interface EffectShotOptions {
  readonly leftOut: readonly Object3D[];
  /** Whether the scene hides what is behind it and Depth Fade fades against it. */
  readonly cutByScene: boolean;
  /** Whether the normals are shot too. The color is then without light. */
  readonly normals: boolean;
}

export interface EffectShot {
  readonly color: FineImage;
  /** The normals relative to the camera, packed into `0..1` and weighted by the opacity. Absent
   *  unless asked for. */
  readonly normals: FineImage | undefined;
}

export class EffectPass {
  private readonly occluders: StudioDepth;
  private readonly fineFrame: HalfFloatFrame;
  private readonly unlit = new MaterialVariants((source) => partVariant(source, "color"));
  private readonly normals = new MaterialVariants((source) => partVariant(source, "normals"));

  constructor(
    private readonly renderer: WebGLRenderer,
    private readonly scene: Scene,
    private readonly depthPass: SceneDepthPass,
  ) {
    this.occluders = new StudioDepth(renderer, scene);
    this.fineFrame = new HalfFloatFrame(renderer);
  }

  /**
   * Shoots the effects alone. The camera is left with the depth of all it sees, for the simulation
   * to read. Where the browser cannot draw into half floats, the levels have no fractions.
   */
  public shoot(
    camera: PerspectiveCamera,
    { leftOut, cutByScene, normals }: EffectShotOptions,
  ): EffectShot {
    const effects = this.depthPass.source?.effects;
    const draw = (): void => {
      this.renderer.clear();
      if (cutByScene && effects !== undefined) {
        this.occluders.draw(camera, effects);
      }
      withoutLayers(camera, [EDITOR_SCENE_LAYER], () => this.renderer.render(this.scene, camera));
    };
    const shootParts = (): EffectShot =>
      !normals || effects === undefined
        ? { color: this.readColor(draw), normals: undefined }
        : {
            color: this.unlit.drawn(effects, () => this.readColor(draw)),
            normals: this.normals.drawn(effects, () => this.readData(draw)),
          };
    /* Depth Fade reads the depth of what the camera sees here. */
    const unseen = cutByScene ? FURNITURE_LAYERS : [...FURNITURE_LAYERS, EDITOR_SCENE_LAYER];
    try {
      return withHidden(leftOut, () =>
        withoutLayers(camera, unseen, () => this.overTransparency(camera, shootParts)),
      );
    } finally {
      this.depthPass.update(camera);
    }
  }

  /** Draws what `camera` sees. */
  public drawTransparent(camera: PerspectiveCamera): PremultipliedImage {
    return this.overTransparency(camera, () =>
      this.readCanvas(() => {
        this.renderer.clear();
        this.renderer.render(this.scene, camera);
      }),
    );
  }

  /** Frees what {@link shoot} draws into. The next shot makes it anew. */
  public releaseTarget(): void {
    this.fineFrame.release();
  }

  public dispose(): void {
    this.releaseTarget();
    this.occluders.dispose();
  }

  /** The colors `draw` draws. They are drawn on the canvas too, which cuts light above white after
   *  every layer. */
  private readColor(draw: () => void): FineImage {
    return fineImage(this.readCanvas(draw), this.fineFrame.read(draw));
  }

  /** The values `draw` draws, none of them above white. */
  private readData(draw: () => void): FineImage {
    return this.fineFrame.read(draw) ?? fineImage(this.readCanvas(draw));
  }

  private readCanvas(draw: () => void): PremultipliedImage {
    const { renderer } = this;
    draw();
    const { x: width, y: height } = renderer.getDrawingBufferSize(new Vector2());
    const pixels = new Uint8Array(width * height * 4);
    const context = renderer.getContext();
    context.readPixels(0, 0, width, height, context.RGBA, context.UNSIGNED_BYTE, pixels);
    return { width, height, pixels };
  }

  /** Runs `draw` with the scene's background off, a transparent clear color and the depth of what
   *  `camera` sees. */
  private overTransparency<T>(camera: PerspectiveCamera, draw: () => T): T {
    const { renderer, scene } = this;
    const { background } = scene;
    const { autoClear } = renderer;
    const clearColor = renderer.getClearColor(new Color());
    const clearAlpha = renderer.getClearAlpha();
    this.depthPass.update(camera);
    // three's "no background" is `null`.
    // eslint-disable-next-line no-restricted-syntax
    scene.background = null;
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = false;
    try {
      return draw();
    } finally {
      scene.background = background;
      renderer.autoClear = autoClear;
      renderer.setClearColor(clearColor, clearAlpha);
    }
  }
}

/** The variant of an effect material that writes `part` of what it lights, blended as it is. */
function partVariant(source: ShaderMaterial, part: LightingPart): ShaderMaterial | undefined {
  const fragmentShader = lightingPartShader(source.fragmentShader, part);
  return fragmentShader === undefined
    ? undefined
    : materialVariant(source, `lighting-${part}`, fragmentShader, {
        transparent: source.transparent,
        depthWrite: source.depthWrite,
        blending: source.blending,
        premultipliedAlpha: source.premultipliedAlpha,
      });
}
