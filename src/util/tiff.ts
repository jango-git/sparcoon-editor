/**
 * Decodes the first image of a TIFF file: 8 or 16 bits a sample, grayscale, RGB or palette color,
 * with or without alpha, in strips or tiles, uncompressed or compressed with LZW, Deflate or
 * PackBits, with or without the horizontal predictor.
 */

import { pipeBytes } from "./bytes";
import type { RgbaImage } from "./png";

const TAG_WIDTH = 256;
const TAG_HEIGHT = 257;
const TAG_BITS_PER_SAMPLE = 258;
const TAG_COMPRESSION = 259;
const TAG_PHOTOMETRIC = 262;
const TAG_STRIP_OFFSETS = 273;
const TAG_SAMPLES_PER_PIXEL = 277;
const TAG_ROWS_PER_STRIP = 278;
const TAG_STRIP_BYTE_COUNTS = 279;
const TAG_PLANAR_CONFIGURATION = 284;
const TAG_PREDICTOR = 317;
const TAG_COLOR_MAP = 320;
const TAG_TILE_WIDTH = 322;
const TAG_TILE_LENGTH = 323;
const TAG_TILE_OFFSETS = 324;
const TAG_TILE_BYTE_COUNTS = 325;
const TAG_EXTRA_SAMPLES = 338;
const TAG_SAMPLE_FORMAT = 339;

const COMPRESSION_NONE = 1;
const COMPRESSION_LZW = 5;
const COMPRESSION_DEFLATE = 8;
const COMPRESSION_PACKBITS = 32773;
const COMPRESSION_DEFLATE_OLD = 32946;

const PHOTOMETRIC_WHITE_IS_ZERO = 0;
const PHOTOMETRIC_BLACK_IS_ZERO = 1;
const PHOTOMETRIC_RGB = 2;
const PHOTOMETRIC_PALETTE = 3;

const PREDICTOR_HORIZONTAL = 2;
const EXTRA_SAMPLE_ASSOCIATED_ALPHA = 1;
const PLANAR_SEPARATE = 2;

/** The byte sizes of the TIFF field types a decoder reads numbers of. */
const TYPE_BYTES: Readonly<Record<number, number>> = { 1: 1, 3: 2, 4: 4, 16: 8 };

/** The tags of an image file directory, each as its list of numbers. */
type Tags = ReadonlyMap<number, readonly number[]>;

/** A rectangle of the image stored as one strip or tile, and where its bytes are. */
interface Block {
  readonly x: number;
  readonly y: number;
  /** The rectangle's size as stored. A tile is stored whole even where it passes the image. */
  readonly width: number;
  readonly height: number;
  /** The plane it holds with separate planes, else 0. */
  readonly plane: number;
  readonly offset: number;
  readonly byteCount: number;
}

/** What the decoder needs to know of the image, read from its tags. */
interface Layout {
  readonly width: number;
  readonly height: number;
  readonly samplesPerPixel: number;
  readonly bytesPerSample: number;
  readonly separatePlanes: boolean;
  readonly compression: number;
  readonly predictor: number;
  readonly littleEndian: boolean;
}

/**
 * The first image of a TIFF file.
 * @throws When `file` is not a TIFF file, is cut short, or holds an image of another kind than
 *   the ones listed above (JPEG compression, floating-point or CMYK samples, BigTIFF).
 */
export async function decodeTiff(file: Uint8Array<ArrayBuffer>): Promise<RgbaImage> {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const order = String.fromCharCode(file[0] ?? 0, file[1] ?? 0);
  if (order !== "II" && order !== "MM") {
    throw new Error("decodeTiff: not a TIFF file");
  }
  const littleEndian = order === "II";
  if (view.getUint16(2, littleEndian) !== 42) {
    throw new Error("decodeTiff: only classic TIFF files are supported, not BigTIFF");
  }
  const tags = readTags(view, view.getUint32(4, littleEndian), littleEndian);
  const layout = layoutOf(tags, littleEndian);
  const samples = new Uint8Array(layout.width * layout.height * layout.samplesPerPixel);
  for (const block of blocksOf(tags, layout)) {
    if (block.offset + block.byteCount > file.length) {
      throw new Error("decodeTiff: the file is cut short");
    }
    const stored = file.subarray(block.offset, block.offset + block.byteCount);
    const blockSamples =
      block.width * block.height * (layout.separatePlanes ? 1 : layout.samplesPerPixel);
    const bytes = await decompress(
      stored,
      layout.compression,
      blockSamples * layout.bytesPerSample,
    );
    placeBlock(samples, bytes, block, layout);
  }
  return { width: layout.width, height: layout.height, pixels: toRgba(samples, tags, layout) };
}

/** The tags of the directory at `offset`, each with the numbers it holds. */
function readTags(view: DataView, offset: number, littleEndian: boolean): Tags {
  const tags = new Map<number, number[]>();
  const count = view.getUint16(offset, littleEndian);
  for (let index = 0; index < count; index++) {
    const entry = offset + 2 + index * 12;
    const tag = view.getUint16(entry, littleEndian);
    const type = view.getUint16(entry + 2, littleEndian);
    const valueCount = view.getUint32(entry + 4, littleEndian);
    const typeBytes = TYPE_BYTES[type];
    if (typeBytes === undefined) {
      continue;
    }
    const inline = valueCount * typeBytes <= 4;
    const start = inline ? entry + 8 : view.getUint32(entry + 8, littleEndian);
    if (start + valueCount * typeBytes > view.byteLength) {
      throw new Error("decodeTiff: the file is cut short");
    }
    const values: number[] = [];
    for (let valueIndex = 0; valueIndex < valueCount; valueIndex++) {
      const at = start + valueIndex * typeBytes;
      values.push(
        typeBytes === 1
          ? view.getUint8(at)
          : typeBytes === 2
            ? view.getUint16(at, littleEndian)
            : typeBytes === 4
              ? view.getUint32(at, littleEndian)
              : Number(view.getBigUint64(at, littleEndian)),
      );
    }
    tags.set(tag, values);
  }
  return tags;
}

function tagValue(tags: Tags, tag: number, fallback?: number): number {
  const value = tags.get(tag)?.[0] ?? fallback;
  if (value === undefined) {
    throw new Error(`decodeTiff: the image has no tag ${String(tag)}`);
  }
  return value;
}

/** The layout of the image `tags` describe, refused when it is of a kind not supported. */
function layoutOf(tags: Tags, littleEndian: boolean): Layout {
  const samplesPerPixel = tagValue(tags, TAG_SAMPLES_PER_PIXEL, 1);
  const bits = tags.get(TAG_BITS_PER_SAMPLE) ?? [1];
  const bitsPerSample = bits[0] ?? 1;
  if (
    bits.some((value) => value !== bitsPerSample) ||
    (bitsPerSample !== 8 && bitsPerSample !== 16)
  ) {
    throw new Error(`decodeTiff: ${bits.join("/")} bits a sample are not supported, only 8 or 16`);
  }
  if ((tags.get(TAG_SAMPLE_FORMAT) ?? [1]).some((format) => format !== 1)) {
    throw new Error("decodeTiff: only unsigned integer samples are supported");
  }
  const compression = tagValue(tags, TAG_COMPRESSION, COMPRESSION_NONE);
  if (
    ![
      COMPRESSION_NONE,
      COMPRESSION_LZW,
      COMPRESSION_DEFLATE,
      COMPRESSION_DEFLATE_OLD,
      COMPRESSION_PACKBITS,
    ].includes(compression)
  ) {
    throw new Error(`decodeTiff: compression ${String(compression)} is not supported`);
  }
  return {
    width: tagValue(tags, TAG_WIDTH),
    height: tagValue(tags, TAG_HEIGHT),
    samplesPerPixel,
    bytesPerSample: bitsPerSample / 8,
    separatePlanes:
      samplesPerPixel > 1 && tagValue(tags, TAG_PLANAR_CONFIGURATION, 1) === PLANAR_SEPARATE,
    compression,
    predictor: tagValue(tags, TAG_PREDICTOR, 1),
    littleEndian,
  };
}

/** Every strip or tile of the image, plane by plane with separate planes. */
function blocksOf(tags: Tags, layout: Layout): Block[] {
  const tiled = tags.has(TAG_TILE_OFFSETS);
  const offsets = tags.get(tiled ? TAG_TILE_OFFSETS : TAG_STRIP_OFFSETS) ?? [];
  const byteCounts = tags.get(tiled ? TAG_TILE_BYTE_COUNTS : TAG_STRIP_BYTE_COUNTS) ?? [];
  const blockWidth = tiled ? tagValue(tags, TAG_TILE_WIDTH) : layout.width;
  const blockHeight = tiled
    ? tagValue(tags, TAG_TILE_LENGTH)
    : Math.min(tagValue(tags, TAG_ROWS_PER_STRIP, layout.height), layout.height);
  const across = Math.ceil(layout.width / blockWidth);
  const down = Math.ceil(layout.height / blockHeight);
  const planes = layout.separatePlanes ? layout.samplesPerPixel : 1;
  if (offsets.length < across * down * planes || byteCounts.length < offsets.length) {
    throw new Error("decodeTiff: the image lists fewer strips or tiles than it needs");
  }
  const blocks: Block[] = [];
  for (let plane = 0; plane < planes; plane++) {
    for (let row = 0; row < down; row++) {
      for (let column = 0; column < across; column++) {
        const index = (plane * down + row) * across + column;
        const y = row * blockHeight;
        blocks.push({
          x: column * blockWidth,
          y,
          width: blockWidth,
          height: tiled ? blockHeight : Math.min(blockHeight, layout.height - y),
          plane,
          offset: offsets[index] as number,
          byteCount: byteCounts[index] as number,
        });
      }
    }
  }
  return blocks;
}

/** `stored` decompressed by `compression`, `byteCount` bytes long (cut or padded with zeros). */
async function decompress(
  stored: Uint8Array,
  compression: number,
  byteCount: number,
): Promise<Uint8Array> {
  const bytes =
    compression === COMPRESSION_LZW
      ? decodeLzw(stored, byteCount)
      : compression === COMPRESSION_PACKBITS
        ? decodePackBits(stored, byteCount)
        : compression === COMPRESSION_DEFLATE || compression === COMPRESSION_DEFLATE_OLD
          ? await pipeBytes(Uint8Array.from(stored), new DecompressionStream("deflate"))
          : stored;
  if (bytes.length === byteCount) {
    return bytes;
  }
  const sized = new Uint8Array(byteCount);
  sized.set(bytes.subarray(0, byteCount));
  return sized;
}

const LZW_CLEAR = 256;
const LZW_END = 257;
const LZW_FIRST_FREE = 258;
const LZW_TABLE_SIZE = 4096;

/**
 * TIFF's LZW: codes of 9 to 12 bits, most significant bit first, widening one code early (when
 * the next free code is one below the width's limit), as TIFF 6.0 writes them.
 */
function decodeLzw(input: Uint8Array, byteCount: number): Uint8Array {
  const output = new Uint8Array(byteCount);
  const prefix = new Int16Array(LZW_TABLE_SIZE);
  const suffix = new Uint8Array(LZW_TABLE_SIZE);
  const lengths = new Uint16Array(LZW_TABLE_SIZE);
  const firstBytes = new Uint8Array(LZW_TABLE_SIZE);
  for (let code = 0; code < 256; code++) {
    prefix[code] = -1;
    suffix[code] = code;
    lengths[code] = 1;
    firstBytes[code] = code;
  }
  let nextCode = LZW_FIRST_FREE;
  let codeWidth = 9;
  let bitPosition = 0;
  let previous = -1;
  let written = 0;
  const totalBits = input.length * 8;

  const write = (code: number): void => {
    const length = lengths[code] as number;
    let entry = code;
    for (let index = length - 1; index >= 0; index--) {
      if (written + index < byteCount) {
        output[written + index] = suffix[entry] as number;
      }
      entry = prefix[entry] as number;
    }
    written += length;
  };
  const addEntry = (previousCode: number, byte: number): void => {
    if (nextCode < LZW_TABLE_SIZE) {
      prefix[nextCode] = previousCode;
      suffix[nextCode] = byte;
      lengths[nextCode] = (lengths[previousCode] as number) + 1;
      firstBytes[nextCode] = firstBytes[previousCode] as number;
      nextCode++;
    }
    if (nextCode >= (1 << codeWidth) - 1 && codeWidth < 12) {
      codeWidth++;
    }
  };

  while (written < byteCount && bitPosition + codeWidth <= totalBits) {
    const byteIndex = bitPosition >>> 3;
    const window =
      ((input[byteIndex] as number) << 16) |
      ((input[byteIndex + 1] ?? 0) << 8) |
      (input[byteIndex + 2] ?? 0);
    const code = (window >>> (24 - (bitPosition & 7) - codeWidth)) & ((1 << codeWidth) - 1);
    bitPosition += codeWidth;
    if (code === LZW_END) {
      break;
    }
    if (code === LZW_CLEAR) {
      nextCode = LZW_FIRST_FREE;
      codeWidth = 9;
      previous = -1;
      continue;
    }
    if (previous === -1) {
      if (code > 255) {
        throw new Error("decodeTiff: the LZW data is corrupt");
      }
      write(code);
    } else if (code < nextCode) {
      write(code);
      addEntry(previous, firstBytes[code] as number);
    } else if (code === nextCode) {
      addEntry(previous, firstBytes[previous] as number);
      write(code);
    } else {
      throw new Error("decodeTiff: the LZW data is corrupt");
    }
    previous = code;
  }
  return output;
}

/** PackBits: a count byte `n`, then `n + 1` bytes as they are for `n` 0 to 127, or one byte
 *  repeated `1 - n` times for `n` -127 to -1. */
function decodePackBits(input: Uint8Array, byteCount: number): Uint8Array {
  const output = new Uint8Array(byteCount);
  let read = 0;
  let written = 0;
  while (read < input.length && written < byteCount) {
    const count = ((input[read] as number) << 24) >> 24;
    read++;
    if (count >= 0) {
      const run = input.subarray(read, read + count + 1);
      output.set(run.subarray(0, byteCount - written), written);
      written += run.length;
      read += count + 1;
    } else if (count !== -128) {
      output.fill(input[read] ?? 0, written, Math.min(byteCount, written + 1 - count));
      written += 1 - count;
      read++;
    }
  }
  return output;
}

/**
 * Writes the samples of `bytes`, one decompressed block, into `samples` as 8-bit values: each row
 * undone from the horizontal predictor first, a 16-bit sample kept by its high byte.
 */
function placeBlock(samples: Uint8Array, bytes: Uint8Array, block: Block, layout: Layout): void {
  const blockSamplesPerPixel = layout.separatePlanes ? 1 : layout.samplesPerPixel;
  const rowSamples = block.width * blockSamplesPerPixel;
  const values = sampleValues(bytes, layout);
  if (layout.predictor === PREDICTOR_HORIZONTAL) {
    const modulus = layout.bytesPerSample === 2 ? 0x10000 : 0x100;
    for (let row = 0; row < block.height; row++) {
      const start = row * rowSamples;
      for (let index = blockSamplesPerPixel; index < rowSamples; index++) {
        values[start + index] =
          ((values[start + index] as number) +
            (values[start + index - blockSamplesPerPixel] as number)) %
          modulus;
      }
    }
  }
  const shift = layout.bytesPerSample === 2 ? 8 : 0;
  const columns = Math.min(block.width, layout.width - block.x);
  for (let row = 0; row < block.height && block.y + row < layout.height; row++) {
    for (let column = 0; column < columns; column++) {
      const pixel = (block.y + row) * layout.width + block.x + column;
      for (let sample = 0; sample < blockSamplesPerPixel; sample++) {
        const value = values[row * rowSamples + column * blockSamplesPerPixel + sample] as number;
        samples[pixel * layout.samplesPerPixel + block.plane + sample] = value >> shift;
      }
    }
  }
}

/** The samples of `bytes` as numbers, 16-bit ones read in the file's byte order. */
function sampleValues(bytes: Uint8Array, layout: Layout): Uint8Array | Uint16Array {
  if (layout.bytesPerSample === 1) {
    return Uint8Array.from(bytes);
  }
  const values = new Uint16Array(bytes.length >> 1);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let index = 0; index < values.length; index++) {
    values[index] = view.getUint16(index * 2, layout.littleEndian);
  }
  return values;
}

/**
 * `samples` as RGBA pixels by the image's photometric interpretation. A sample after the color
 * ones is alpha, unpremultiplied when the image stores it premultiplied.
 */
function toRgba(samples: Uint8Array, tags: Tags, layout: Layout): Uint8Array<ArrayBuffer> {
  const photometric = tagValue(tags, TAG_PHOTOMETRIC, PHOTOMETRIC_BLACK_IS_ZERO);
  const colorSamples = photometric === PHOTOMETRIC_RGB ? 3 : 1;
  if (layout.samplesPerPixel < colorSamples) {
    throw new Error("decodeTiff: an RGB image needs three samples a pixel");
  }
  const hasAlpha = layout.samplesPerPixel > colorSamples;
  const premultiplied = tags.get(TAG_EXTRA_SAMPLES)?.[0] === EXTRA_SAMPLE_ASSOCIATED_ALPHA;
  if (
    ![
      PHOTOMETRIC_WHITE_IS_ZERO,
      PHOTOMETRIC_BLACK_IS_ZERO,
      PHOTOMETRIC_RGB,
      PHOTOMETRIC_PALETTE,
    ].includes(photometric)
  ) {
    throw new Error(
      `decodeTiff: photometric interpretation ${String(photometric)} is not supported`,
    );
  }
  const palette = photometric === PHOTOMETRIC_PALETTE ? paletteOf(tags, layout) : undefined;
  const pixelCount = layout.width * layout.height;
  const pixels = new Uint8Array(pixelCount * 4);
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    const source = pixel * layout.samplesPerPixel;
    const target = pixel * 4;
    const first = samples[source] as number;
    if (palette !== undefined) {
      pixels.set(palette.subarray(first * 3, first * 3 + 3), target);
    } else if (colorSamples === 3) {
      pixels[target] = first;
      pixels[target + 1] = samples[source + 1] as number;
      pixels[target + 2] = samples[source + 2] as number;
    } else {
      const gray = photometric === PHOTOMETRIC_WHITE_IS_ZERO ? 255 - first : first;
      pixels.fill(gray, target, target + 3);
    }
    const alpha = hasAlpha ? (samples[source + colorSamples] as number) : 255;
    pixels[target + 3] = alpha;
    if (premultiplied && alpha > 0 && alpha < 255) {
      for (let channel = 0; channel < 3; channel++) {
        pixels[target + channel] = Math.min(
          255,
          Math.round(((pixels[target + channel] as number) * 255) / alpha),
        );
      }
    }
  }
  return pixels;
}

/** The palette of an 8-bit palette image as RGB triplets, from its 16-bit color map. */
function paletteOf(tags: Tags, layout: Layout): Uint8Array {
  const map = tags.get(TAG_COLOR_MAP);
  const entries = 1 << (layout.bytesPerSample * 8);
  if (layout.bytesPerSample !== 1 || map === undefined || map.length < entries * 3) {
    throw new Error("decodeTiff: a palette image needs 8-bit samples and a full color map");
  }
  const palette = new Uint8Array(entries * 3);
  for (let index = 0; index < entries; index++) {
    for (let channel = 0; channel < 3; channel++) {
      palette[index * 3 + channel] = (map[channel * entries + index] as number) >> 8;
    }
  }
  return palette;
}
