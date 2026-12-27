import { PerspectiveCamera, Scene, Texture, type WebGLRenderer } from "three";

import { NO_PREVIEW_ASSETS, type PreviewAssets } from "../../src/render/previewAssets";
import { SceneEmitters } from "../../src/render/sceneEmitters";

export interface PreviewOptions {
  /** What the stub renderer claims; the headless suite never has a real WebGL context. */
  readonly webgl2?: boolean;
  /** The content library's assets, by name. */
  readonly assets?: () => PreviewAssets;
  /** Whether the project ships no Baseline tier, asked on each sync. */
  readonly isWebGL2Only?: () => boolean;
}

const created: SceneEmitters[] = [];

/**
 * A live preview on the baseline tier over a fresh scene, with the caret parked at 0. The renderer
 * is a shape stub covering the only properties ever read (`capabilities.isWebGL2`, and
 * `properties` for programs that did not link: none, since nothing compiles) - this headless
 * suite's no-real-WebGL policy (tests/setup.ts). Release it with {@link destroyPreviews}.
 */
export function createPreview(options: PreviewOptions = {}): SceneEmitters {
  const renderer = {
    capabilities: { isWebGL2: options.webgl2 ?? false },
    properties: { get: (): object => ({}) },
  } as unknown as WebGLRenderer;
  const emitters = new SceneEmitters(
    new Scene(),
    () => new Texture(),
    new PerspectiveCamera(),
    renderer,
    "baseline",
    () => 0,
    options.assets ?? ((): PreviewAssets => NO_PREVIEW_ASSETS),
    options.isWebGL2Only,
  );
  created.push(emitters);
  return emitters;
}

/** Destroys every preview {@link createPreview} made since the last call (an `afterEach` hook). */
export function destroyPreviews(): void {
  for (const emitters of created.splice(0)) {
    emitters.destroy();
  }
}
