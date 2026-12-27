/** How a render sink composites, as its parameter stores it. */

import type { FXRenderMode } from "sparcoon";

import type { FXParamMeta } from "../engine/core/nodes/FXSocketSpec";

/** How the surface sink composites the fragment's alpha (see the runtime `FXRenderMode`). */
export type RenderMode = FXRenderMode;

export const RENDER_MODE_OPTIONS: readonly RenderMode[] = [
  "blending",
  "alphaHash",
  "alphaTest",
  "opaque",
];
export const DEFAULT_RENDER_MODE: RenderMode = "blending";

/** Normalizes an unknown `renderMode` parameter value to a known mode. */
export function coerceRenderMode(value: unknown): RenderMode {
  return (RENDER_MODE_OPTIONS as readonly string[]).includes(value as string)
    ? (value as RenderMode)
    : DEFAULT_RENDER_MODE;
}

/** The surface sink's render-mode selector: how the fragment's alpha composites into the
 *  framebuffer. Structural - reshapes which surface sockets show, so a change rebuilds. */
export const RENDER_MODE_PARAM: FXParamMeta = {
  kind: "structural",
  type: "enum",
  options: RENDER_MODE_OPTIONS,
  default: DEFAULT_RENDER_MODE,
};

export const RENDER_MODE_PARAM_KEY = "renderMode";
