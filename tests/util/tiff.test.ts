import { deflateSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { decodeTiff } from "../../src/util/tiff";

type Entry = readonly [tag: number, type: number, values: readonly number[]];

/**
 * A TIFF file holding `blocks` (each a strip or tile's stored bytes) after the header, and one
 * directory with `entries`, the block offsets and byte counts filled in under `offsetsTag` and
 * `countsTag`.
 */
function tiffOf(options: {
  readonly littleEndian?: boolean;
  readonly entries: readonly Entry[];
  readonly blocks: readonly Uint8Array[];
  readonly offsetsTag?: number;
  readonly countsTag?: number;
}): Uint8Array<ArrayBuffer> {
  const littleEndian = options.littleEndian ?? true;
  const blockBytes = options.blocks.reduce((sum, block) => sum + block.length, 0);
  const offsets: number[] = [];
  let at = 8;
  for (const block of options.blocks) {
    offsets.push(at);
    at += block.length;
  }
  const entries: Entry[] = [
    ...options.entries,
    [options.offsetsTag ?? 273, 4, offsets] as const,
    [options.countsTag ?? 279, 4, options.blocks.map((block) => block.length)] as const,
  ].sort((a, b) => a[0] - b[0]);
  const directory = 8 + blockBytes;
  const valuesStart = directory + 2 + entries.length * 12 + 4;
  const extra: number[] = [];
  const file = new Uint8Array(valuesStart + 4096);
  const view = new DataView(file.buffer);
  file.set(littleEndian ? [0x49, 0x49] : [0x4d, 0x4d]);
  view.setUint16(2, 42, littleEndian);
  view.setUint32(4, directory, littleEndian);
  let blockAt = 8;
  for (const block of options.blocks) {
    file.set(block, blockAt);
    blockAt += block.length;
  }
  view.setUint16(directory, entries.length, littleEndian);
  entries.forEach(([tag, type, values], index) => {
    const entry = directory + 2 + index * 12;
    const size = type === 3 ? 2 : 4;
    view.setUint16(entry, tag, littleEndian);
    view.setUint16(entry + 2, type, littleEndian);
    view.setUint32(entry + 4, values.length, littleEndian);
    const inline = values.length * size <= 4;
    const target = inline ? entry + 8 : valuesStart + extra.length;
    if (!inline) {
      view.setUint32(entry + 8, target, littleEndian);
      extra.push(...new Array<number>(values.length * size).fill(0));
    }
    values.forEach((value, valueIndex) => {
      if (size === 2) {
        view.setUint16(target + valueIndex * 2, value, littleEndian);
      } else {
        view.setUint32(target + valueIndex * 4, value, littleEndian);
      }
    });
  });
  return file.subarray(0, valuesStart + extra.length);
}

const SHORT = 3;

/** The tags of an 8-bit image of `width` x `height`, `samples` a pixel. */
function baseEntries(width: number, height: number, samples: number, more: readonly Entry[] = []) {
  return [
    [256, SHORT, [width]],
    [257, SHORT, [height]],
    [258, SHORT, new Array<number>(samples).fill(8)],
    [262, SHORT, [samples >= 3 ? 2 : 1]],
    [277, SHORT, [samples]],
    ...more,
  ] as const satisfies readonly Entry[];
}

/** TIFF's LZW of `bytes`, with only 9-bit codes: the table is cleared before it would widen. */
function lzwOf(bytes: readonly number[]): Uint8Array {
  const codes: number[] = [256];
  let table = new Map<string, number>();
  let next = 258;
  let current = "";
  for (const byte of bytes) {
    const extended = current === "" ? String(byte) : `${current},${String(byte)}`;
    if (current === "" || table.has(extended) || !extended.includes(",")) {
      current = extended;
      continue;
    }
    codes.push(codeOf(current, table));
    table.set(extended, next++);
    if (next === 510) {
      codes.push(256);
      table = new Map();
      next = 258;
    }
    current = String(byte);
  }
  codes.push(codeOf(current, table), 257);
  const output: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const code of codes) {
    buffer = (buffer << 9) | code;
    bits += 9;
    while (bits >= 8) {
      output.push((buffer >> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (bits > 0) {
    output.push((buffer << (8 - bits)) & 0xff);
  }
  return Uint8Array.from(output);
}

function codeOf(sequence: string, table: ReadonlyMap<string, number>): number {
  return sequence.includes(",") ? (table.get(sequence) as number) : Number(sequence);
}

/** Bytes differenced as the horizontal predictor stores them: each sample less the one a pixel
 *  before it in its row. */
function differenced(samples: readonly number[], rowSamples: number, step: number): number[] {
  return samples.map((value, index) =>
    index % rowSamples < step ? value : (value - samples[index - step]) & 0xff,
  );
}

describe("decodeTiff", () => {
  const rgb = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120];

  it("reads an uncompressed RGB strip as opaque RGBA", async () => {
    const image = await decodeTiff(
      tiffOf({ entries: baseEntries(2, 2, 3), blocks: [Uint8Array.from(rgb)] }),
    );
    expect([image.width, image.height]).toEqual([2, 2]);
    expect([...image.pixels]).toEqual([
      10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255,
    ]);
  });

  it("reads LZW, Deflate and PackBits strips undone from the horizontal predictor", async () => {
    const samples = Array.from({ length: 4 * 3 * 4 }, (_, index) => (index * 37 + 11) & 0xff);
    const stored = differenced(samples, 4 * 4, 4);
    const expected = [...samples];
    for (const [compression, bytes] of [
      [5, lzwOf(stored)],
      [8, deflateSync(Uint8Array.from(stored))],
      [32773, Uint8Array.from([stored.length - 1, ...stored])],
    ] as const) {
      const image = await decodeTiff(
        tiffOf({
          entries: baseEntries(4, 3, 4, [
            [259, SHORT, [compression]],
            [317, SHORT, [2]],
            [338, SHORT, [2]],
          ]),
          blocks: [bytes],
        }),
      );
      expect([...image.pixels]).toEqual(expected);
    }
  });

  it("decodes LZW past a cleared table", async () => {
    const samples = Array.from({ length: 3000 }, (_, index) => (index * index + 7) & 0xff);
    const image = await decodeTiff(
      tiffOf({
        entries: baseEntries(3000, 1, 1, [[259, SHORT, [5]]]),
        blocks: [lzwOf(samples)],
      }),
    );
    expect([...image.pixels].filter((_, index) => index % 4 === 0)).toEqual(samples);
  });

  it("reads 16-bit big-endian samples by their high byte, and several strips", async () => {
    const image = await decodeTiff(
      tiffOf({
        littleEndian: false,
        entries: [
          [256, SHORT, [1]],
          [257, SHORT, [2]],
          [258, SHORT, [16]],
          [262, SHORT, [1]],
          [277, SHORT, [1]],
          [278, SHORT, [1]],
        ],
        blocks: [Uint8Array.from([0x12, 0x34]), Uint8Array.from([0xab, 0xcd])],
      }),
    );
    expect([...image.pixels]).toEqual([0x12, 0x12, 0x12, 255, 0xab, 0xab, 0xab, 255]);
  });

  it("unpremultiplies associated alpha and reads tiles cut at the image's edge", async () => {
    const tile = (value: number): Uint8Array =>
      Uint8Array.from(Array.from({ length: 16 * 16 }, () => [value, value, value, 128]).flat());
    const image = await decodeTiff(
      tiffOf({
        entries: [
          ...baseEntries(20, 1, 4, [[338, SHORT, [1]]]),
          [322, SHORT, [16]],
          [323, SHORT, [16]],
        ],
        blocks: [tile(64), tile(32)],
        offsetsTag: 324,
        countsTag: 325,
      }),
    );
    expect([...image.pixels.subarray(0, 4)]).toEqual([128, 128, 128, 128]);
    expect([...image.pixels.subarray(19 * 4, 20 * 4)]).toEqual([64, 64, 64, 128]);
  });

  it("refuses JPEG compression and a file that is not a TIFF", async () => {
    await expect(
      decodeTiff(
        tiffOf({ entries: baseEntries(2, 2, 3, [[259, SHORT, [7]]]), blocks: [new Uint8Array(4)] }),
      ),
    ).rejects.toThrow(/compression 7/);
    await expect(decodeTiff(Uint8Array.from([1, 2, 3, 4]))).rejects.toThrow(/not a TIFF/);
  });
});
