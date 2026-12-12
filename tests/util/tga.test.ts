import { describe, expect, it } from "vitest";

import { decodeTga } from "../../src/util/tga";

/** A TGA file of `type` with a header for `width` x `height` at `bits` a pixel, then `body`. */
function tgaOf(options: {
  readonly type: number;
  readonly width: number;
  readonly height: number;
  readonly bits: number;
  readonly descriptor?: number;
  readonly colorMap?: { readonly length: number; readonly bits: number };
  readonly body: readonly number[];
}): Uint8Array {
  const header = new Uint8Array(18);
  const view = new DataView(header.buffer);
  header[1] = options.colorMap === undefined ? 0 : 1;
  header[2] = options.type;
  view.setUint16(5, options.colorMap?.length ?? 0, true);
  header[7] = options.colorMap?.bits ?? 0;
  view.setUint16(12, options.width, true);
  view.setUint16(14, options.height, true);
  header[16] = options.bits;
  header[17] = options.descriptor ?? 0;
  return Uint8Array.from([...header, ...options.body]);
}

describe("decodeTga", () => {
  it("reads uncompressed 24-bit pixels stored bottom-up as top-down RGBA, opaque", () => {
    const image = decodeTga(
      tgaOf({
        type: 2,
        width: 2,
        height: 2,
        bits: 24,
        /* Blue, green, red: the bottom row first. */
        body: [0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255],
      }),
    );
    expect([image.width, image.height]).toEqual([2, 2]);
    expect([...image.pixels]).toEqual([
      0, 0, 255, 255, 255, 255, 255, 255, 255, 0, 0, 255, 0, 255, 0, 255,
    ]);
  });

  it("reads run-length 32-bit pixels stored top-down, with their alpha", () => {
    const image = decodeTga(
      tgaOf({
        type: 10,
        width: 3,
        height: 1,
        bits: 32,
        descriptor: 0x28,
        /* A run of two, then one raw pixel. */
        body: [0x81, 10, 20, 30, 128, 0x00, 1, 2, 3, 4],
      }),
    );
    expect([...image.pixels]).toEqual([30, 20, 10, 128, 30, 20, 10, 128, 3, 2, 1, 4]);
  });

  it("reads 32-bit pixels whose alpha is zero everywhere as opaque", () => {
    const image = decodeTga(
      tgaOf({ type: 2, width: 1, height: 1, bits: 32, body: [10, 20, 30, 0] }),
    );
    expect([...image.pixels]).toEqual([30, 20, 10, 255]);
  });

  it("reads grayscale, 16-bit color and color-mapped pixels", () => {
    expect([
      ...decodeTga(tgaOf({ type: 3, width: 1, height: 1, bits: 8, body: [77] })).pixels,
    ]).toEqual([77, 77, 77, 255]);
    /* 0x7c00 is full red with the alpha bit clear; another pixel sets it. */
    expect([
      ...decodeTga(tgaOf({ type: 2, width: 2, height: 1, bits: 16, body: [0, 0x7c, 0x1f, 0x80] }))
        .pixels,
    ]).toEqual([255, 0, 0, 0, 0, 0, 255, 255]);
    expect([
      ...decodeTga(
        tgaOf({
          type: 1,
          width: 2,
          height: 1,
          bits: 8,
          colorMap: { length: 2, bits: 24 },
          body: [0, 0, 255, 255, 0, 0, 1, 0],
        }),
      ).pixels,
    ]).toEqual([0, 0, 255, 255, 255, 0, 0, 255]);
  });

  it("refuses a file that is cut short", () => {
    expect(() =>
      decodeTga(tgaOf({ type: 2, width: 2, height: 2, bits: 24, body: [1, 2, 3] })),
    ).toThrow(/cut short/);
  });
});
