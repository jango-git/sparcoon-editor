import { describe, expect, it } from "vitest";

import { FINE_STEPS, fineImage, straightPixels } from "../../src/util/premultipliedImage";

describe("straight pixels", () => {
  it("start from the top row and keep additive light", () => {
    const image = {
      width: 1,
      height: 2,
      pixels: Uint8Array.from([64, 0, 0, 128, 100, 40, 0, 0]),
    };
    expect([...straightPixels(image)]).toEqual([255, 102, 0, 100, 128, 0, 0, 128]);
  });
});

describe("fine image", () => {
  const image = { width: 2, height: 1, pixels: Uint8Array.from([3, 3, 2, 3, 255, 60, 0, 255]) };

  it("takes the fractions of the finer take, but not its light above white", () => {
    const faint = [3, 2.75, 2.5, 3.25];
    const cutLater = [255, 200, 0, 255];
    const pixels = Uint16Array.from([...faint, ...cutLater], (level) => level * FINE_STEPS);
    expect(
      Array.from(fineImage(image, { ...image, pixels }).pixels, (steps) => steps / FINE_STEPS),
    ).toEqual([...faint, ...[255, 60, 0, 255]]);
  });

  it("has whole levels without a finer take", () => {
    expect(Array.from(fineImage(image).pixels, (steps) => steps / FINE_STEPS)).toEqual([
      ...image.pixels,
    ]);
  });
});
