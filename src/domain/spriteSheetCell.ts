/** The pixels of one cell of a sheet: where they read a frame from, and what fills them. */

import type { PixelBox } from "../util/pixelBox";
import { CHANNELS, COLORS } from "../util/pixelChannels";
import { FINE_STEPS } from "../util/premultipliedImage";
import type { SpriteSheetSettings } from "./spriteSheet";

/** How far from the drawn pixels color spreads under full transparency, in sheet pixels. */
const COLOR_SPREAD = 8;

/** Where the pixels of one axis of a cell read from: the first source pixel and its weights. */
export interface AxisSample {
  readonly target: number;
  readonly first: number;
  readonly weights: readonly number[];
}

/**
 * The samples of a cell's pixels along one axis. The cell starts at `cellStart` and is `cellLength`
 * sheet pixels long, and holds `cropLength` source pixels from `cropStart`. Each pixel averages the
 * source pixels it covers, at least one pixel's width of them. A sample has no pixels outside
 * `[0, sourceLength)`, which count as empty.
 */
export function axisSamples(
  cellStart: number,
  cellLength: number,
  cropStart: number,
  cropLength: number,
  sourceLength: number,
): AxisSample[] {
  const scale = cropLength / cellLength;
  const extent = Math.max(scale, 1);
  const samples: AxisSample[] = [];
  const end = Math.ceil(cellStart + cellLength - 0.5);
  for (let target = Math.ceil(cellStart - 0.5); target < end; target += 1) {
    const from = cropStart + (target + 0.5 - cellStart) * scale - extent / 2;
    const to = from + extent;
    const first = Math.max(0, Math.floor(from));
    const last = Math.min(sourceLength, Math.ceil(to));
    const weights: number[] = [];
    for (let pixel = first; pixel < last; pixel += 1) {
      weights.push((Math.min(to, pixel + 1) - Math.max(from, pixel)) / extent);
    }
    samples.push({ target, first, weights });
  }
  return samples;
}

/** The columns and the rows of a cell's pixels. */
export interface CellSamples {
  readonly across: readonly AxisSample[];
  readonly down: readonly AxisSample[];
}

/** Where cell `index` of a sheet reads `crop` of a frame, of which only `box` has pixels. */
export function cellSamples(
  { size, columns, rows }: SpriteSheetSettings,
  crop: PixelBox,
  index: number,
  box: PixelBox,
): CellSamples {
  const width = size / columns;
  const height = size / rows;
  return {
    across: axisSamples(
      (index % columns) * width,
      width,
      crop.left - box.left,
      crop.width,
      box.width,
    ),
    down: axisSamples(
      Math.floor(index / columns) * height,
      height,
      crop.top - box.top,
      crop.height,
      box.height,
    ),
  };
}

/** The four-channel `pixels` of a frame's `box`, in fine steps, scaled to a cell, in levels. */
export function scaledToCell(
  pixels: Uint16Array | Float32Array,
  box: PixelBox,
  { across, down }: CellSamples,
): Float32Array {
  const stride = across.length * CHANNELS;
  const rows = new Float32Array(stride * box.height);
  let to = 0;
  for (let row = 0; row < box.height; row += 1) {
    for (const { first, weights } of across) {
      for (let index = 0; index < weights.length; index += 1) {
        const weight = (weights[index] as number) / FINE_STEPS;
        const from = (row * box.width + first + index) * CHANNELS;
        for (let channel = 0; channel < CHANNELS; channel += 1) {
          rows[to + channel] =
            (rows[to + channel] as number) + weight * (pixels[from + channel] as number);
        }
      }
      to += CHANNELS;
    }
  }
  const cell = new Float32Array(stride * down.length);
  down.forEach(({ first, weights }, row) => {
    for (let index = 0; index < weights.length; index += 1) {
      const weight = weights[index] as number;
      const from = (first + index) * stride;
      for (let at = 0; at < stride; at += 1) {
        cell[row * stride + at] =
          (cell[row * stride + at] as number) + weight * (rows[from + at] as number);
      }
    }
  });
  return cell;
}

/**
 * Gives the pixels of a cell that are fully transparent in `color`, near the drawn ones, the
 * average of those, so that filtering does not change the edges. Does so in every one of `sheets`,
 * laid out alike, each a square of `size`.
 */
export function spreadUnderTransparency(
  color: Uint8Array,
  sheets: readonly Uint8Array[],
  size: number,
  { across, down }: CellSamples,
): void {
  const width = across.length;
  const height = down.length;
  const left = across[0]?.target ?? 0;
  const top = down[0]?.target ?? 0;
  const offsetOf = (cell: number): number =>
    ((top + Math.floor(cell / width)) * size + left + (cell % width)) * CHANNELS;
  /* The step each pixel got its color in: 0 for a drawn one, 255 for none yet. */
  const steps = new Uint8Array(width * height).fill(255);
  let edge: number[] = [];
  for (let cell = 0; cell < steps.length; cell += 1) {
    if ((color[offsetOf(cell) + 3] as number) > 0) {
      steps[cell] = 0;
      edge.push(cell);
    }
  }
  for (let step = 1; step <= COLOR_SPREAD && edge.length > 0; step += 1) {
    const reached: number[] = [];
    for (const cell of edge) {
      for (const neighbor of neighborsOf(cell, width, height)) {
        if (steps[neighbor] === 255) {
          steps[neighbor] = step;
          reached.push(neighbor);
        }
      }
    }
    for (const cell of reached) {
      const sources = neighborsOf(cell, width, height)
        .filter((neighbor) => (steps[neighbor] as number) < step)
        .map(offsetOf);
      for (const sheet of sheets) {
        writeAverage(sheet, offsetOf(cell), sources);
      }
    }
    edge = reached;
  }
}

/** Writes the average color of the pixels at `sources` to the one at `at`. */
function writeAverage(sheet: Uint8Array, at: number, sources: readonly number[]): void {
  for (let channel = 0; channel < COLORS; channel += 1) {
    let sum = 0;
    for (const source of sources) {
      sum += sheet[source + channel] as number;
    }
    sheet[at + channel] = Math.round(sum / sources.length);
  }
}

/** The up to eight pixels around `cell` of a `width` x `height` grid. */
function neighborsOf(cell: number, width: number, height: number): number[] {
  const column = cell % width;
  const row = Math.floor(cell / width);
  const neighbors: number[] = [];
  for (let y = Math.max(0, row - 1); y <= Math.min(height - 1, row + 1); y += 1) {
    for (let x = Math.max(0, column - 1); x <= Math.min(width - 1, column + 1); x += 1) {
      const neighbor = y * width + x;
      if (neighbor !== cell) {
        neighbors.push(neighbor);
      }
    }
  }
  return neighbors;
}
