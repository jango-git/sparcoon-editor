/**
 * The fragment shader of an overdraw variant: the effect's own shader with one line that writes a
 * single layer step, so additive blending sums the layers drawn over each pixel. Where the line
 * goes decides what is counted.
 */

import { atMainEnd, atMainStart } from "./fragmentMain";

/** What an overdraw view counts per pixel. */
export type OverdrawCount =
  /** Every fragment the quad rasterizes, transparent texels included: the fill cost. */
  | "rasterized"
  /** Only fragments that survive the shader's discards (alpha floor, cutoff, alpha hash). */
  | "surviving";

// One layer in an 8-bit channel: the blend adds whole steps, so a pixel holds up to 255 layers.
const LAYER = "gl_FragColor = vec4(1.0 / 255.0);";

/**
 * `fragmentShader` with the layer write, or `undefined` when it has no single `main` the write can
 * be placed in. `rasterized` writes and returns at the top of `main`, before any discard;
 * `surviving` writes at its end, after every discard has run.
 */
export function overdrawFragmentShader(
  fragmentShader: string,
  count: OverdrawCount,
): string | undefined {
  return count === "rasterized"
    ? atMainStart(fragmentShader, `${LAYER}\nreturn;`)
    : atMainEnd(fragmentShader, LAYER);
}
