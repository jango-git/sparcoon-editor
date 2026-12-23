/**
 * The normals of a sprite sheet: relative to the camera of the bake, so in the tangent space of a
 * plane that faces it, and packed from `-1..1` into `0..255`.
 */

import type { PixelBox } from "../util/pixelBox";
import { CHANNELS, COLORS } from "../util/pixelChannels";
import { type FineImage, straightOpacity } from "../util/premultipliedImage";
import type { CellSamples } from "./spriteSheetCell";

/** The packed normal of a surface facing the camera. */
const FLAT_NORMAL = [128, 128, 255] as const;

/** The normals of `image` within `box`, their weight divided out. */
export function trimmedNormals({ width, height, pixels }: FineImage, box: PixelBox): Uint8Array {
  const normals = new Uint8Array(box.width * box.height * COLORS);
  let to = 0;
  for (let row = 0; row < box.height; row += 1) {
    let from = ((height - 1 - box.top - row) * width + box.left) * CHANNELS;
    for (let column = 0; column < box.width; column += 1) {
      const weight = pixels[from + 3] as number;
      for (let channel = 0; channel < COLORS; channel += 1) {
        normals[to + channel] =
          weight === 0
            ? (FLAT_NORMAL[channel] as number)
            : Math.min(255, Math.round(((pixels[from + channel] as number) / weight) * 255));
      }
      from += CHANNELS;
      to += COLORS;
    }
  }
  return normals;
}

/** `normals` unpacked to `-1..1` and weighted by the opacity of `pixels`, which comes fourth. */
export function weightedNormals(pixels: Uint16Array, normals: Uint8Array): Float32Array {
  const weighted = new Float32Array(pixels.length);
  for (let pixel = 0; pixel * CHANNELS < pixels.length; pixel += 1) {
    const at = pixel * CHANNELS;
    const opacity = straightOpacity(
      pixels[at] as number,
      pixels[at + 1] as number,
      pixels[at + 2] as number,
      pixels[at + 3] as number,
    );
    for (let channel = 0; channel < COLORS; channel += 1) {
      weighted[at + channel] =
        opacity * ((normals[pixel * COLORS + channel] as number) / 127.5 - 1);
    }
    weighted[at + 3] = opacity;
  }
  return weighted;
}

/** Writes the summed normals of `cell` at unit length. Where they cancel out it stays flat. */
export function writeNormals(
  sheet: Uint8Array,
  size: number,
  { across, down }: CellSamples,
  cell: Float32Array,
): void {
  let from = 0;
  for (const { target: row } of down) {
    for (const { target: column } of across) {
      const length = Math.hypot(
        cell[from] as number,
        cell[from + 1] as number,
        cell[from + 2] as number,
      );
      if (length > 0) {
        const at = (row * size + column) * CHANNELS;
        for (let channel = 0; channel < COLORS; channel += 1) {
          sheet[at + channel] = Math.round(
            ((cell[from + channel] as number) / length) * 127.5 + 127.5,
          );
        }
      }
      from += CHANNELS;
    }
  }
}

/** An opaque sheet of normals that all face the camera. */
export function flatNormals(size: number): Uint8Array<ArrayBuffer> {
  const normals = new Uint8Array(size * size * CHANNELS);
  for (let at = 0; at < normals.length; at += CHANNELS) {
    normals.set(FLAT_NORMAL, at);
    normals[at + 3] = 255;
  }
  return normals;
}
