/**
 * Decodes TGA images: true-color, grayscale and color-mapped, uncompressed or run-length encoded,
 * stored from any corner.
 */

import type { RgbaImage } from "./png";

const HEADER_BYTES = 18;
const TYPE_COLOR_MAPPED = 1;
const TYPE_TRUE_COLOR = 2;
const TYPE_GRAYSCALE = 3;
const RUN_LENGTH_FLAG = 8;
const RIGHT_TO_LEFT = 0x10;
const TOP_TO_BOTTOM = 0x20;

/** How one stored pixel of a TGA file reads as RGBA. */
type PixelReader = (bytes: Uint8Array, offset: number, rgba: Uint8Array, at: number) => void;

/**
 * The image of a TGA file. A file whose alpha is zero at every pixel is read as opaque, since such
 * files store no alpha in the alpha bits.
 * @throws When `file` is not a TGA file of a kind listed above or is cut short.
 */
export function decodeTga(file: Uint8Array): RgbaImage {
  if (file.length < HEADER_BYTES) {
    throw new Error("decodeTga: the file is shorter than a TGA header");
  }
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const idLength = file[0] as number;
  const colorMapType = file[1] as number;
  const imageType = file[2] as number;
  const colorMapFirst = view.getUint16(3, true);
  const colorMapLength = view.getUint16(5, true);
  const colorMapEntryBits = file[7] as number;
  const width = view.getUint16(12, true);
  const height = view.getUint16(14, true);
  const pixelBits = file[16] as number;
  const descriptor = file[17] as number;
  const baseType = imageType & ~RUN_LENGTH_FLAG;
  const runLength = (imageType & RUN_LENGTH_FLAG) !== 0;
  if (width === 0 || height === 0) {
    throw new Error("decodeTga: the image has no pixels");
  }

  let offset = HEADER_BYTES + idLength;
  let palette: Uint8Array | undefined;
  if (colorMapType === 1) {
    const entryBytes = Math.ceil(colorMapEntryBits / 8);
    const entryReader = colorReader(colorMapEntryBits);
    palette = new Uint8Array((colorMapFirst + colorMapLength) * 4);
    for (let index = 0; index < colorMapLength; index++) {
      entryReader(file, offset + index * entryBytes, palette, (colorMapFirst + index) * 4);
    }
    offset += colorMapLength * entryBytes;
  }

  const read = pixelReader(baseType, pixelBits, palette);
  const pixelBytes = Math.ceil(pixelBits / 8);
  const stored = new Uint8Array(width * height * 4);
  const pixelCount = width * height;
  let pixel = 0;
  while (pixel < pixelCount) {
    if (!runLength) {
      requireBytes(file, offset + pixelBytes);
      read(file, offset, stored, pixel * 4);
      offset += pixelBytes;
      pixel++;
      continue;
    }
    requireBytes(file, offset + 1 + pixelBytes);
    const packet = file[offset] as number;
    const count = Math.min((packet & 0x7f) + 1, pixelCount - pixel);
    offset += 1;
    if ((packet & 0x80) !== 0) {
      read(file, offset, stored, pixel * 4);
      for (let repeat = 1; repeat < count; repeat++) {
        stored.copyWithin((pixel + repeat) * 4, pixel * 4, pixel * 4 + 4);
      }
      offset += pixelBytes;
    } else {
      requireBytes(file, offset + count * pixelBytes);
      for (let index = 0; index < count; index++) {
        read(file, offset + index * pixelBytes, stored, (pixel + index) * 4);
      }
      offset += count * pixelBytes;
    }
    pixel += count;
  }

  const pixels = orient(stored, width, height, descriptor);
  makeOpaqueWithoutAlpha(pixels);
  return { width, height, pixels };
}

function requireBytes(file: Uint8Array, end: number): void {
  if (end > file.length) {
    throw new Error("decodeTga: the file is cut short");
  }
}

/** The reader of one pixel of an image of `baseType` and `pixelBits`. */
function pixelReader(
  baseType: number,
  pixelBits: number,
  palette: Uint8Array | undefined,
): PixelReader {
  if (baseType === TYPE_TRUE_COLOR) {
    return colorReader(pixelBits);
  }
  if (baseType === TYPE_GRAYSCALE && (pixelBits === 8 || pixelBits === 16)) {
    return (bytes, offset, rgba, at) => {
      const gray = bytes[offset] as number;
      rgba[at] = gray;
      rgba[at + 1] = gray;
      rgba[at + 2] = gray;
      rgba[at + 3] = pixelBits === 16 ? (bytes[offset + 1] as number) : 255;
    };
  }
  if (
    baseType === TYPE_COLOR_MAPPED &&
    palette !== undefined &&
    (pixelBits === 8 || pixelBits === 16)
  ) {
    return (bytes, offset, rgba, at) => {
      const index =
        pixelBits === 8
          ? (bytes[offset] as number)
          : (bytes[offset] as number) | ((bytes[offset + 1] as number) << 8);
      rgba.set(palette.subarray(index * 4, index * 4 + 4), at);
    };
  }
  throw new Error(
    `decodeTga: images of type ${String(baseType)} with ${String(pixelBits)} bits a pixel are not supported`,
  );
}

/** The reader of a color of `bits`: 15 or 16 (5 bits a channel, then one of alpha), 24 or 32
 *  (blue, green, red, then alpha). */
function colorReader(bits: number): PixelReader {
  if (bits === 24 || bits === 32) {
    return (bytes, offset, rgba, at) => {
      rgba[at] = bytes[offset + 2] as number;
      rgba[at + 1] = bytes[offset + 1] as number;
      rgba[at + 2] = bytes[offset] as number;
      rgba[at + 3] = bits === 32 ? (bytes[offset + 3] as number) : 255;
    };
  }
  if (bits === 15 || bits === 16) {
    return (bytes, offset, rgba, at) => {
      const value = (bytes[offset] as number) | ((bytes[offset + 1] as number) << 8);
      rgba[at] = expandFiveBits((value >> 10) & 0x1f);
      rgba[at + 1] = expandFiveBits((value >> 5) & 0x1f);
      rgba[at + 2] = expandFiveBits(value & 0x1f);
      rgba[at + 3] = bits === 16 && (value & 0x8000) === 0 ? 0 : 255;
    };
  }
  throw new Error(`decodeTga: colors of ${String(bits)} bits are not supported`);
}

function expandFiveBits(value: number): number {
  return (value << 3) | (value >> 2);
}

/** `stored` rows reordered to start at the top left, as `descriptor` says they were stored. */
function orient(
  stored: Uint8Array,
  width: number,
  height: number,
  descriptor: number,
): Uint8Array<ArrayBuffer> {
  const fromRight = (descriptor & RIGHT_TO_LEFT) !== 0;
  const fromTop = (descriptor & TOP_TO_BOTTOM) !== 0;
  const pixels = new Uint8Array(stored.length);
  for (let y = 0; y < height; y++) {
    const sourceRow = fromTop ? y : height - 1 - y;
    for (let x = 0; x < width; x++) {
      const sourceColumn = fromRight ? width - 1 - x : x;
      const source = (sourceRow * width + sourceColumn) * 4;
      pixels.set(stored.subarray(source, source + 4), (y * width + x) * 4);
    }
  }
  return pixels;
}

/** Sets every alpha of `pixels` to opaque when all of them are zero. */
function makeOpaqueWithoutAlpha(pixels: Uint8Array): void {
  for (let at = 3; at < pixels.length; at += 4) {
    if (pixels[at] !== 0) {
      return;
    }
  }
  for (let at = 3; at < pixels.length; at += 4) {
    pixels[at] = 255;
  }
}
