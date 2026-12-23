/** Captured frames cut down to what is drawn in them, and the crop a sheet takes of them all. */

import type { PixelBox } from "../util/pixelBox";
import { CHANNELS } from "../util/pixelChannels";
import { FINE_STEPS, type FineImage } from "../util/premultipliedImage";
import type { SpriteSheetSettings } from "./spriteSheet";
import { trimmedNormals } from "./spriteSheetNormals";

/** The drawn part of a captured frame, in fine steps and rows from the top, within a frame of
 *  `width` x `height`. */
export interface TrimmedFrame {
  readonly width: number;
  readonly height: number;
  readonly box: PixelBox;
  readonly pixels: Uint16Array;
  /** RGB, the normal of what each pixel shows relative to the camera, packed into `0..255`. */
  readonly normals: Uint8Array | undefined;
}

/** The channel value below which a pixel counts as empty, in fine steps. */
const VISIBLE_LEVEL = 2 * FINE_STEPS;
/** The empty border inside a cell, in sheet pixels, that keeps filtering off the next cell. */
const CELL_MARGIN = 2;
/** How many frame pixels wider the drawn part gets when it is enlarged, half of it on each side. */
const ENLARGED_BLUR = 1;

/** The part of `image` that something is drawn in. It has no width when nothing is. */
export function drawnBox({ width, height, pixels }: FineImage): PixelBox {
  let left = width;
  let right = -1;
  let bottom = height;
  let top = -1;
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const at = (row * width + column) * CHANNELS;
      if (
        (pixels[at] as number) >= VISIBLE_LEVEL ||
        (pixels[at + 1] as number) >= VISIBLE_LEVEL ||
        (pixels[at + 2] as number) >= VISIBLE_LEVEL ||
        (pixels[at + 3] as number) >= VISIBLE_LEVEL
      ) {
        left = Math.min(left, column);
        right = Math.max(right, column);
        bottom = Math.min(bottom, row);
        top = Math.max(top, row);
      }
    }
  }
  return right < 0
    ? { left: 0, top: 0, width: 0, height: 0 }
    : { left, top: height - 1 - top, width: right - left + 1, height: top - bottom + 1 };
}

/**
 * `image` cut down to its drawn pixels. `normals` is the same frame with the packed normals as its
 * light, weighted by the opacity.
 */
export function trimFrame(image: FineImage, normals?: FineImage): TrimmedFrame {
  const { width, height, pixels } = image;
  const box = drawnBox(image);
  const trimmed = new Uint16Array(box.width * box.height * CHANNELS);
  for (let row = 0; row < box.height; row += 1) {
    const from = ((height - 1 - box.top - row) * width + box.left) * CHANNELS;
    trimmed.set(pixels.subarray(from, from + box.width * CHANNELS), row * box.width * CHANNELS);
  }
  return {
    width,
    height,
    box,
    pixels: trimmed,
    normals: normals === undefined || box.width === 0 ? undefined : trimmedNormals(normals, box),
  };
}

export function isEmptyFrame(frame: TrimmedFrame): boolean {
  return frame.box.width === 0;
}

/** Whether something drawn in `frame` reaches its edge, so may go on past it. */
export function touchesFrameEdge({
  box,
  width,
  height,
}: Pick<TrimmedFrame, "box" | "width" | "height">): boolean {
  return (
    box.width > 0 &&
    (box.left === 0 ||
      box.top === 0 ||
      box.left + box.width === width ||
      box.top + box.height === height)
  );
}

/**
 * The part of the frames a cell holds: everything drawn in any of them, centered, in the cell's
 * proportions and with its margin. It may reach past the frames. `undefined` when all are empty.
 */
export function spriteSheetCrop(
  frames: readonly TrimmedFrame[],
  settings: SpriteSheetSettings,
): PixelBox | undefined {
  const boxes = frames.filter((frame) => !isEmptyFrame(frame)).map((frame) => frame.box);
  if (boxes.length === 0) {
    return undefined;
  }
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  const right = Math.max(...boxes.map((box) => box.left + box.width));
  const bottom = Math.max(...boxes.map((box) => box.top + box.height));
  const cellWidth = settings.size / settings.columns;
  const cellHeight = settings.size / settings.rows;
  const scale = Math.max(
    (right - left + ENLARGED_BLUR) / (cellWidth - 2 * CELL_MARGIN),
    (bottom - top + ENLARGED_BLUR) / (cellHeight - 2 * CELL_MARGIN),
  );
  const width = cellWidth * scale;
  const height = cellHeight * scale;
  return {
    left: (left + right - width) / 2,
    top: (top + bottom - height) / 2,
    width,
    height,
  };
}
