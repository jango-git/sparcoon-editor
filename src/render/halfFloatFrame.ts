/**
 * Reads a frame back with finer color than the canvas has, by drawing it into half floats with the
 * canvas's color encoding: the layers blend in sRGB, as on screen. three encodes so for a target
 * only when it is marked as a headset's.
 */

import {
  DataUtils,
  HalfFloatType,
  SRGBColorSpace,
  Vector2,
  type WebGLRenderer,
  WebGLRenderTarget,
} from "three";

import { FINE_STEPS, type FineImage } from "../util/premultipliedImage";
import { sizedTarget } from "./offscreenPass";

/** The samples a pixel of the target takes, as many as browsers give the canvas. */
const TARGET_SAMPLES = 4;

export class HalfFloatFrame {
  private target: WebGLRenderTarget | undefined = undefined;

  constructor(private readonly renderer: WebGLRenderer) {}

  /** What `draw` draws, or `undefined`, with nothing drawn, where the browser cannot draw into half
   *  floats. */
  public read(draw: () => void): FineImage | undefined {
    const { renderer } = this;
    if (!drawsHalfFloats(renderer)) {
      return undefined;
    }
    const target = sizedTarget(
      this.target,
      renderer.getDrawingBufferSize(new Vector2()),
      createScreenColorTarget,
    );
    this.target = target;
    const { width, height } = target;
    const drawn = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    try {
      draw();
      const pixels = new Uint16Array(width * height * 4);
      renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
      return { width, height, pixels: halfFloatsToFineSteps(pixels) };
    } finally {
      renderer.setRenderTarget(drawn);
    }
  }

  /** Frees the target. The next read makes it anew. */
  public release(): void {
    this.target?.dispose();
    this.target = undefined;
  }
}

function drawsHalfFloats({ capabilities, extensions }: WebGLRenderer): boolean {
  return (
    extensions.has("EXT_color_buffer_half_float") ||
    (capabilities.isWebGL2 && extensions.has("EXT_color_buffer_float"))
  );
}

/** A half-float target three draws into with the canvas's color encoding and tone mapping. */
function createScreenColorTarget(width: number, height: number): WebGLRenderTarget {
  const target = new WebGLRenderTarget(width, height, {
    type: HalfFloatType,
    colorSpace: SRGBColorSpace,
    samples: TARGET_SAMPLES,
  });
  return Object.assign(target, { isXRRenderTarget: true });
}

/** The fine steps of every half float, by its bits. Made on first use. */
let fineStepsByBits: Uint16Array | undefined;

/** Turns half floats of `0..1` into fine steps in place, cut to that range. */
function halfFloatsToFineSteps(pixels: Uint16Array): Uint16Array {
  fineStepsByBits ??= Uint16Array.from({ length: 0x10000 }, (_, bits) => {
    const value = DataUtils.fromHalfFloat(bits);
    return Math.round(Math.min(1, Math.max(0, value || 0)) * 255 * FINE_STEPS);
  });
  const steps = fineStepsByBits;
  for (let at = 0; at < pixels.length; at += 1) {
    pixels[at] = steps[pixels[at] as number] as number;
  }
  return pixels;
}
