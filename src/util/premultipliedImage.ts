/**
 * Images with premultiplied alpha, as WebGL reads a frame back, and their straight-alpha form.
 *
 * A premultiplied pixel holds the light `c` it adds and the share `a` of the background it hides, so
 * it lies over a background as `c + (1 - a) * background`. Additive light has `c` above `a`. The
 * straight form keeps the opacity `o = max(a, c.r, c.g, c.b)` and the color `c / o`, so no light is
 * lost, and over black it looks the same.
 */

/** RGBA, rows from the bottom. */
export interface PremultipliedImage {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

/** The steps a level of `0..255` has in a {@link FineImage}. */
export const FINE_STEPS = 256;

/** A premultiplied image whose levels are divided into {@link FINE_STEPS}, so the color of a nearly
 *  transparent pixel survives the division by its opacity. RGBA, rows from the bottom. */
export interface FineImage {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint16Array;
}

/** How far a channel of two takes of a frame may differ by rounding alone, in fine steps. */
const ROUNDING_STEPS = 4 * FINE_STEPS;

/**
 * `image` with the fractions of its levels, from `finer`, the same frame drawn with finer rounding.
 * A pixel where the two differ by more than rounding keeps the levels of `image`, since light above
 * white is cut there after every layer, and in `finer` it is not.
 */
export function fineImage(image: PremultipliedImage, finer?: FineImage): FineImage {
  const take = finer?.pixels;
  const { width, height, pixels: levels } = image;
  const pixels = new Uint16Array(levels.length);
  for (let at = 0; at < pixels.length; at += 4) {
    const red = (levels[at] as number) * FINE_STEPS;
    const green = (levels[at + 1] as number) * FINE_STEPS;
    const blue = (levels[at + 2] as number) * FINE_STEPS;
    const coverage = (levels[at + 3] as number) * FINE_STEPS;
    if (
      take !== undefined &&
      Math.abs(red - (take[at] as number)) <= ROUNDING_STEPS &&
      Math.abs(green - (take[at + 1] as number)) <= ROUNDING_STEPS &&
      Math.abs(blue - (take[at + 2] as number)) <= ROUNDING_STEPS &&
      Math.abs(coverage - (take[at + 3] as number)) <= ROUNDING_STEPS
    ) {
      pixels[at] = take[at] as number;
      pixels[at + 1] = take[at + 1] as number;
      pixels[at + 2] = take[at + 2] as number;
      pixels[at + 3] = take[at + 3] as number;
    } else {
      pixels[at] = red;
      pixels[at + 1] = green;
      pixels[at + 2] = blue;
      pixels[at + 3] = coverage;
    }
  }
  return { width, height, pixels };
}

/** The opacity a premultiplied pixel has in the straight form. */
export function straightOpacity(
  red: number,
  green: number,
  blue: number,
  coverage: number,
): number {
  return Math.max(red, green, blue, coverage);
}

/** The straight-alpha pixels of `image`, rows from the top. */
export function straightPixels(image: PremultipliedImage): Uint8ClampedArray<ArrayBuffer> {
  const { width, height, pixels } = image;
  const straight = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const from = (height - 1 - row) * width * 4;
    const to = row * width * 4;
    for (let offset = 0; offset < width * 4; offset += 4) {
      const red = pixels[from + offset] ?? 0;
      const green = pixels[from + offset + 1] ?? 0;
      const blue = pixels[from + offset + 2] ?? 0;
      const opacity = straightOpacity(red, green, blue, pixels[from + offset + 3] ?? 0);
      const scale = opacity > 0 ? 255 / opacity : 0;
      straight[to + offset] = red * scale;
      straight[to + offset + 1] = green * scale;
      straight[to + offset + 2] = blue * scale;
      straight[to + offset + 3] = opacity;
    }
  }
  return straight;
}
