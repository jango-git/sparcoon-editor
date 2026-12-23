import { describe, expect, it } from "vitest";

import { spriteSheetMotion } from "../../src/domain/spriteSheetMotion";
import type { RgbaImage } from "../../src/util/png";

const SIZE = 256;

/** A sheet of 2 x 2 cells of 128 pixels, each with a soft white spot at its center from `spots`. */
function sheet(spots: readonly (readonly [number, number] | undefined)[], radius = 16): RgbaImage {
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  spots.forEach((spot, index) => {
    if (spot === undefined) {
      return;
    }
    for (let at = 0; at < 128 * 128; at += 1) {
      const x = at % 128;
      const y = Math.floor(at / 128);
      const alpha = 255 * Math.exp(-((x - spot[0]) ** 2 + (y - spot[1]) ** 2) / radius ** 2);
      const left = (index % 2) * 128 + x;
      const top = Math.floor(index / 2) * 128 + y;
      pixels.set([255, 255, 255, Math.round(alpha)], (top * SIZE + left) * 4);
    }
  });
  return { width: SIZE, height: SIZE, pixels };
}

const GRID = { columns: 2, rows: 2, frames: 3 };

/** The vector of the motion image at a share of cell `index`, in shares of the cell, up positive. */
function vectorAt(
  { image, strength }: { image: RgbaImage; strength: number },
  index: number,
  across: number,
  down: number,
): readonly [number, number] {
  const column = Math.floor(((index % 2) + across) * (image.width / 2));
  const row = Math.floor((Math.floor(index / 2) + down) * (image.height / 2));
  const at = (row * image.width + column) * 4;
  const unpacked = (byte: number): number => (((byte - 128) / 127) * strength * 2) / 100;
  return [unpacked(image.pixels[at]), unpacked(image.pixels[at + 1])];
}

describe("sprite sheet motion", () => {
  it("points where the content goes by the next frame, up being positive", async () => {
    const motion = (await spriteSheetMotion(
      GRID,
      sheet([
        [56, 64],
        [68, 58],
        [68, 58],
      ]),
    ))!;
    expect(motion.image).toMatchObject({ width: 64, height: 64 });
    const [right, up] = vectorAt(motion, 0, 0.5, 0.48);
    expect(right).toBeCloseTo(12 / 128, 1);
    expect(right).toBeGreaterThan(0.07);
    expect(up).toBeGreaterThan(0.03);
    expect(motion.warnings).toEqual([]);
  });

  it("is still in the last frame, in cells without one and beside an empty frame", async () => {
    const motion = (await spriteSheetMotion(GRID, sheet([[50, 64], undefined, [70, 64]])))!;
    expect(motion.strength).toBe(0);
    expect(motion.image.pixels.slice(0, 4)).toEqual(Uint8Array.of(128, 128, 0, 255));
    expect(new Set(motion.image.pixels)).toEqual(new Set([128, 0, 255]));
  });

  it("keeps every read of a frame in its cell", async () => {
    const motion = (await spriteSheetMotion(
      GRID,
      sheet(
        [
          [8, 64],
          [20, 64],
          [32, 64],
        ],
        24,
      ),
    ))!;
    for (let step = 0; step < 32; step += 1) {
      const along = (step + 0.5) / 32;
      const [right] = vectorAt(motion, 0, along, 0.5);
      expect(Math.abs(right)).toBeLessThanOrEqual(Math.min(along, 1 - along) + 1e-3);
    }
    expect(vectorAt(motion, 0, 0.01, 0.5)[0]).toBe(0);
  });

  it("has nothing to say of one frame", async () => {
    expect(await spriteSheetMotion({ ...GRID, frames: 1 }, sheet([[64, 64]]))).toBeUndefined();
  });

  it("warns when the motion does not take the frames to each other", async () => {
    const motion = (await spriteSheetMotion(
      { ...GRID, frames: 2 },
      sheet(
        [
          [20, 20],
          [108, 108],
        ],
        3,
      ),
    ))!;
    expect(motion.warnings).toEqual(["mismatched"]);
  });
});
