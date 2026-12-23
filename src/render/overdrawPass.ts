/**
 * The preview's overdraw view: how many effect layers are drawn over each pixel, shown as a heat
 * ramp in place of the shaded frame. The effects draw with a variant of each of their own materials
 * that adds one layer per fragment; the studio only occludes them.
 */

import {
  AddEquation,
  type Camera,
  Color,
  CustomBlending,
  type Object3D,
  OneFactor,
  type Scene,
  type ShaderMaterial,
  Vector2,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";

import { materialVariant, MaterialVariants } from "./materialVariants";
import { drawnSize, sizedTarget, StudioDepth, withoutFurniture } from "./offscreenPass";
import { OverdrawRamp } from "./overdrawRamp";
import { type OverdrawCount, overdrawFragmentShader } from "./overdrawShader";

/** The layer counts over a whole frame. A pixel holds at most 255 layers; more read as 255. */
export interface OverdrawStats {
  readonly width: number;
  readonly height: number;
  /** Fragments drawn over the frame: the sum of every pixel's layers. */
  readonly fragments: number;
  /** Pixels with at least one layer. */
  readonly covered: number;
  /** The most layers over one pixel. */
  readonly max: number;
}

export interface OverdrawSource {
  /** The effects' root; everything else in the scene only hides what is behind it. */
  readonly effects: Object3D;
}

export class OverdrawPass {
  public source: OverdrawSource | undefined = undefined;

  private target: WebGLRenderTarget | undefined = undefined;
  private readonly size = new Vector2();
  private readonly studio: StudioDepth;
  private readonly ramp = new OverdrawRamp();
  private readonly variants: Readonly<Record<OverdrawCount, MaterialVariants>> = {
    rasterized: new MaterialVariants((source) => buildVariant(source, "rasterized")),
    surviving: new MaterialVariants((source) => buildVariant(source, "surviving")),
  };
  private readonly pixel = new Uint8Array(4);
  // The whole frame's counts for {@link stats}, kept while the frame size stays.
  private frame = new Uint8Array(0);
  private readonly clearColor = new Color();

  constructor(
    private readonly renderer: WebGLRenderer,
    scene: Scene,
  ) {
    this.studio = new StudioDepth(renderer, scene);
  }

  public render(camera: Camera, count: OverdrawCount): void {
    this.ramp.draw(this.renderer, camera, this.countLayers(camera, count).texture);
  }

  /**
   * Counts `camera`'s layers into an offscreen target the size of the current one, read by
   * {@link countAt} and {@link stats}. The studio is drawn into that target's depth alone, so an
   * effect behind the ground counts nothing, as early-z drops it.
   */
  public countLayers(camera: Camera, count: OverdrawCount): WebGLRenderTarget {
    const drawn = this.renderer.getRenderTarget();
    this.target = sizedTarget(
      this.target,
      drawnSize(this.renderer, this.size),
      (width, height) => new WebGLRenderTarget(width, height),
    );
    const effects = this.source?.effects;
    const { autoClear } = this.renderer;
    const clearAlpha = this.renderer.getClearAlpha();
    this.renderer.getClearColor(this.clearColor);
    this.renderer.setRenderTarget(this.target);
    this.renderer.setClearColor(0x000000, 0);
    // Cleared once here: the studio's depth and the counts then add up in the one target.
    this.renderer.autoClear = false;
    try {
      this.renderer.clear();
      if (effects !== undefined) {
        this.studio.draw(camera, effects);
        this.drawCounts(camera, effects, count);
      }
    } finally {
      this.renderer.autoClear = autoClear;
      this.renderer.setRenderTarget(drawn);
      this.renderer.setClearColor(this.clearColor, clearAlpha);
    }
    return this.target;
  }

  /**
   * The layer count at drawing-buffer pixel (`x`, `y`), `y` down from the top, in the last
   * {@link countLayers}; `undefined` outside it or before one.
   */
  public countAt(x: number, y: number): number | undefined {
    const target = this.target;
    if (target === undefined || x < 0 || y < 0 || x >= target.width || y >= target.height) {
      return undefined;
    }
    this.renderer.readRenderTargetPixels(
      target,
      Math.floor(x),
      target.height - 1 - Math.floor(y),
      1,
      1,
      this.pixel,
    );
    return this.pixel[0];
  }

  public measure(camera: Camera, count: OverdrawCount): OverdrawStats {
    const target = this.countLayers(camera, count);
    const { width, height } = target;
    if (this.frame.length !== width * height * 4) {
      this.frame = new Uint8Array(width * height * 4);
    }
    this.renderer.readRenderTargetPixels(target, 0, 0, width, height, this.frame);
    let fragments = 0;
    let covered = 0;
    let max = 0;
    for (let index = 0; index < this.frame.length; index += 4) {
      const layers = this.frame[index] ?? 0;
      fragments += layers;
      covered += layers > 0 ? 1 : 0;
      max = Math.max(max, layers);
    }
    return { width, height, fragments, covered, max };
  }

  public release(): void {
    this.target?.dispose();
    this.target = undefined;
    this.frame = new Uint8Array(0);
  }

  public dispose(): void {
    this.release();
    this.studio.dispose();
    this.ramp.dispose();
  }

  /**
   * The effects alone, onto the studio's depth, each drawn with its overdraw variant. A root that
   * is no `Scene` draws without the background, the fog and the studio lights, none of which
   * change the count.
   */
  private drawCounts(camera: Camera, effects: Object3D, count: OverdrawCount): void {
    withoutFurniture(camera, () => {
      this.variants[count].drawn(effects, () => this.renderer.render(effects, camera));
    });
  }
}

/** The overdraw variant of an effect material: the layer write summed by additive blending. */
function buildVariant(source: ShaderMaterial, count: OverdrawCount): ShaderMaterial | undefined {
  const fragmentShader = overdrawFragmentShader(source.fragmentShader, count);
  return fragmentShader === undefined
    ? undefined
    : materialVariant(source, `overdraw-${count}`, fragmentShader, {
        transparent: true,
        depthWrite: false,
        blending: CustomBlending,
        blendEquation: AddEquation,
        blendSrc: OneFactor,
        blendDst: OneFactor,
      });
}
