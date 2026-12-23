import { describe, expect, it } from "vitest";

import {
  defaultSpriteSheetSettings,
  spriteSheetProblem,
  type SpriteSheetSettings,
  spriteSheetTimes,
} from "../../src/domain/spriteSheet";
import { spriteSheetCrop, trimFrame } from "../../src/domain/spriteSheetFrames";
import { SpriteSheetImageMaker } from "../../src/domain/spriteSheetImages";
import { composeSpriteSheet } from "../../src/domain/spriteSheetPixels";
import { DEFAULT_VIEWPORT_VIEW } from "../../src/domain/viewportView";
import { FINE_STEPS, type FineImage } from "../../src/util/premultipliedImage";

const DEFAULTS = defaultSpriteSheetSettings(DEFAULT_VIEWPORT_VIEW, 2);

type Pixel = readonly [number, number, number, number];

/** A frame, given from the top row down, as WebGL would read it back. */
function frame(rows: readonly (readonly Pixel[])[]): FineImage {
  return {
    width: rows[0].length,
    height: rows.length,
    pixels: Uint16Array.from([...rows].reverse().flat(2), (level) => level * FINE_STEPS),
  };
}

/** A 64 x 64 frame with a `pixel` square of `side` at (`left`, `top`). */
function square(left: number, top: number, side: number, pixel: Pixel): FineImage {
  return frame(
    Array.from({ length: 64 }, (_, y) =>
      Array.from({ length: 64 }, (_, x): Pixel => {
        const inside = x >= left && x < left + side && y >= top && y < top + side;
        return inside ? pixel : [0, 0, 0, 0];
      }),
    ),
  );
}

async function bake(
  images: readonly FineImage[],
  settings: SpriteSheetSettings,
  normals?: FineImage,
) {
  const frames = images.map((image) => trimFrame(image, normals));
  const crop = spriteSheetCrop(frames, settings);
  if (crop === undefined) {
    throw new Error("empty");
  }
  const sheet = await composeSpriteSheet(settings, frames, crop);
  const given = new SpriteSheetImageMaker(sheet).make(settings);
  const at = (x: number, y: number): number[] => [
    ...(given.color?.pixels ?? []).slice(
      (y * settings.size + x) * 4,
      (y * settings.size + x) * 4 + 4,
    ),
  ];
  return { ...given, sheet, warnings: [...sheet.warnings, ...given.warnings], at };
}

const SMALL: SpriteSheetSettings = { ...DEFAULTS, size: 512, columns: 2, rows: 2, frames: 2 };

describe("sprite sheet images", () => {
  it("keeps an image that a switch of the other one leaves as it was", async () => {
    const lit = square(20, 20, 20, [100, 100, 100, 100]);
    const settings = { ...SMALL, normals: true, normalsAlpha: true, colorAlpha: true };
    const { sheet } = await bake([lit], settings, square(20, 20, 20, [50, 50, 100, 100]));
    const maker = new SpriteSheetImageMaker(sheet);
    const both = maker.make(settings);
    const opaque = maker.make({ ...settings, colorAlpha: false });
    expect(opaque.color).not.toBe(both.color);
    expect(opaque.normals).toBe(both.normals);
  });
});

describe("sprite sheet settings", () => {
  it("defaults to a sound, full sheet over the timeline", () => {
    expect(spriteSheetProblem(DEFAULTS)).toBeUndefined();
    expect(DEFAULTS).toMatchObject({ duration: 2, columns: 8, rows: 8, frames: 64 });
  });

  it.each<[Partial<SpriteSheetSettings>, RegExp]>([
    [{ size: 1000 as never }, /size/],
    [{ start: -1 }, /start/],
    [{ duration: 0 }, /duration/],
    [{ fps: 0 }, /fps/],
    [{ camera: {} as never }, /camera/],
    [{ columns: 2.5 }, /columns/],
    [{ rows: 17 }, /rows/],
    [{ frames: 65 }, /frames/],
    [{ leftOut: [1] as never }, /leftOut/],
    [{ cutByScene: 1 as never }, /cutByScene/],
    [{ normalsAlpha: 1 as never }, /normalsAlpha/],
    [{ color: false }, /color or normals/],
  ])("refuses %o", (patch, problem) => {
    expect(spriteSheetProblem({ ...DEFAULTS, ...patch })).toMatch(problem);
  });

  it("takes frame i at i / n of the duration, none before the first step", () => {
    const settings = { ...DEFAULTS, start: 0, duration: 2, columns: 4, rows: 1, frames: 4 };
    expect(spriteSheetTimes(settings, 0.1)).toEqual([0.1, 0.5, 1, 1.5]);
    expect(spriteSheetTimes({ ...settings, start: 3 }, 0.1)).toEqual([3, 3.5, 4, 4.5]);
  });
});

describe("sprite sheet pixels", () => {
  it("trims a frame to what is drawn, from the top", () => {
    const trimmed = trimFrame(square(10, 5, 3, [0, 0, 0, 255]));
    expect(trimmed.box).toEqual({ left: 10, top: 5, width: 3, height: 3 });
  });

  it("crops every frame alike, around all that is drawn", () => {
    const frames = [square(8, 20, 8, [0, 0, 0, 255]), square(40, 20, 8, [0, 0, 0, 255])];
    const crop = spriteSheetCrop(
      frames.map((image) => trimFrame(image)),
      SMALL,
    );
    expect(crop?.width).toBeCloseTo(crop?.height ?? 0);
    expect((crop?.left ?? 0) + (crop?.width ?? 0) / 2).toBeCloseTo(28);
    expect((crop?.top ?? 0) + (crop?.height ?? 0) / 2).toBeCloseTo(24);
    expect(spriteSheetCrop([trimFrame(square(0, 0, 0, [0, 0, 0, 0]))], SMALL)).toBeUndefined();
  });

  it("writes covering light as its color and alpha, with no additivity", async () => {
    const { at, additivity, warnings } = await bake([square(20, 20, 20, [64, 32, 0, 128])], SMALL);
    expect(at(128, 128)).toEqual([128, 64, 0, 128]);
    expect(additivity).toBe(0);
    expect(warnings).not.toContain("mixed");
  });

  it("keeps purely additive light, with an additivity of 1", async () => {
    const { at, additivity, warnings } = await bake([square(20, 20, 20, [200, 100, 0, 0])], SMALL);
    expect(at(128, 128)).toEqual([255, 128, 0, 200]);
    expect(additivity).toBe(1);
    expect(warnings).not.toContain("mixed");
  });

  it("reports light and smoke in one sheet as mixed", async () => {
    const { additivity, warnings } = await bake(
      [square(20, 20, 20, [200, 100, 0, 0]), square(20, 20, 20, [50, 50, 50, 200])],
      SMALL,
    );
    expect(additivity).toBeCloseTo(0.5);
    expect(warnings).toContain("mixed");
  });

  it("warns of a cut, enlarged or unfinished effect", async () => {
    const pixel: Pixel = [0, 0, 0, 255];
    const nothing = square(0, 0, 0, pixel);
    const inside = await bake([square(12, 12, 40, pixel), nothing], {
      ...SMALL,
      columns: 16,
      rows: 16,
    });
    expect(inside.warnings).toEqual([]);
    expect((await bake([square(44, 20, 20, pixel), nothing], SMALL)).warnings).toEqual([
      "clipped",
      "enlarged",
    ]);
    expect((await bake([square(20, 20, 20, pixel)], SMALL)).warnings).toContain("unfinished");
  });

  it("lays frames out row by row and leaves a border inside each cell", async () => {
    const { at } = await bake(
      [square(0, 0, 64, [255, 0, 0, 255]), square(0, 0, 64, [0, 255, 0, 255])],
      SMALL,
    );
    expect(at(128, 128)).toEqual([255, 0, 0, 255]);
    expect(at(384, 128)).toEqual([0, 255, 0, 255]);
    expect(at(128, 384)).toEqual([0, 0, 0, 0]);
    expect(at(255, 128)[3]).toBe(0);
    expect(at(256, 128)[3]).toBe(0);
  });

  it("spreads color under the transparent pixels beside the drawn ones, within the cell", async () => {
    const { at } = await bake([square(0, 0, 64, [255, 0, 0, 255])], SMALL);
    expect(at(0, 128)).toEqual([255, 0, 0, 0]);
    expect(at(255, 128)).toEqual([255, 0, 0, 0]);
    expect(at(256, 128)).toEqual([0, 0, 0, 0]);
  });

  it("keeps the color of faint light through every opacity", async () => {
    const color = [1, 0.8, 0.6];
    const { at } = await bake(
      [
        frame(
          Array.from({ length: 64 }, (_row, y) =>
            Array.from({ length: 64 }, (_column, x): Pixel => {
              const opacity = 2 + (y * 64 + x) / 512;
              return [color[0] * opacity, color[1] * opacity, color[2] * opacity, opacity];
            }),
          ),
        ),
      ],
      SMALL,
    );
    for (let y = 8; y < 248; y += 8) {
      const [red, green, blue, opacity] = at(128, y);
      expect(opacity).toBeGreaterThan(0);
      expect(opacity).toBeLessThan(11);
      expect(red).toBe(255);
      expect(Math.abs(green - 204)).toBeLessThanOrEqual(1);
      expect(Math.abs(blue - 153)).toBeLessThanOrEqual(1);
    }
  });

  it("writes the normals beside the color, at unit length and flat where nothing is drawn", async () => {
    const color = square(20, 20, 20, [100, 100, 100, 100]);
    /* Half of the light of a tilted layer and half of one facing the camera, weighted by 100. */
    const normals = square(20, 20, 20, [75, 50, 85, 100]);
    const frame = trimFrame(color, normals);
    const crop = spriteSheetCrop([frame], SMALL);
    const sheet = await composeSpriteSheet(SMALL, [frame], crop ?? frame.box);
    const at = (x: number, y: number): number[] => [
      ...(sheet.normals?.pixels ?? []).slice((y * 512 + x) * 4, (y * 512 + x) * 4 + 4),
    ];
    const [red, green, blue, alpha] = at(128, 128);
    expect(alpha).toBe(255);
    expect(Math.hypot(red - 127.5, green - 127.5, blue - 127.5)).toBeCloseTo(127.5, -0.5);
    expect(red).toBeGreaterThan(200);
    expect(Math.abs(green - 127.5)).toBeLessThan(2);
    expect(at(400, 400)).toEqual([128, 128, 255, 255]);
    expect(at(1, 128)).toEqual([red, green, blue, 255]);
  });

  it("has no normals without them in the frames", async () => {
    expect((await bake([square(20, 20, 20, [9, 9, 9, 9])], SMALL)).normals).toBeUndefined();
  });

  describe("without transparency", () => {
    const smoke = square(20, 20, 20, [64, 32, 0, 128]);
    const glow = square(20, 20, 20, [200, 100, 0, 0]);
    const facing = square(20, 20, 20, [64, 64, 128, 128]);

    it("lays the color over black, to be added", async () => {
      const { at, additivity, warnings } = await bake([glow], { ...SMALL, colorAlpha: false });
      expect(at(128, 128)).toEqual([200, 100, 0, 255]);
      expect(at(400, 400)).toEqual([0, 0, 0, 255]);
      expect(additivity).toBe(1);
      expect(warnings).not.toContain("opaque");
    });

    it("warns of an effect that covers what is behind it", async () => {
      const { at, warnings } = await bake([smoke], { ...SMALL, colorAlpha: false });
      expect(at(128, 128)).toEqual([64, 32, 0, 255]);
      expect(warnings).toContain("opaque");
      expect(warnings).not.toContain("mixed");
    });

    it("keeps the full color where the normals have the transparency", async () => {
      const settings = { ...SMALL, colorAlpha: false, normals: true, normalsAlpha: true };
      const { at, normals, additivity, warnings, sheet } = await bake([smoke], settings, facing);
      expect(at(128, 128)).toEqual([128, 64, 0, 255]);
      expect(normals?.pixels[(128 * 512 + 128) * 4 + 3]).toBe(128);
      expect(normals?.pixels[3]).toBe(0);
      expect(additivity).toBe(0);
      expect(warnings).not.toContain("opaque");
      expect(sheet.color.pixels[3]).toBe(0);
      expect(sheet.normals?.pixels[3]).toBe(255);
    });

    it("warns of normals alone without it", async () => {
      const settings = { ...SMALL, color: false, normals: true };
      const { warnings } = await bake([glow], settings, square(20, 20, 20, [100, 100, 200, 200]));
      expect(warnings).toContain("opaque");
    });
  });

  it("gives the average color, weighted by opacity, of a sheet without the color image", async () => {
    const { color, averageColor } = await bake(
      [square(20, 20, 20, [150, 0, 0, 150]), square(20, 20, 20, [0, 50, 0, 50])],
      { ...SMALL, color: false, normals: true, normalsAlpha: true },
      square(20, 20, 20, [75, 75, 150, 150]),
    );
    expect(color).toBeUndefined();
    expect(averageColor[0]).toBeCloseTo(0.75);
    expect(averageColor[1]).toBeCloseTo(0.25);
    expect(averageColor[2]).toBe(0);
  });
});
