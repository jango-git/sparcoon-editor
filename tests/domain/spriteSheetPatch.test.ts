import { describe, expect, it } from "vitest";

import {
  defaultSpriteSheetSettings,
  spriteSheetProblem,
  type SpriteSheetSettings,
} from "../../src/domain/spriteSheet";
import { patchedSpriteSheet, spriteSheetFps } from "../../src/domain/spriteSheetPatch";
import { DEFAULT_VIEWPORT_VIEW } from "../../src/domain/viewportView";

type Timing = readonly [
  duration: number,
  fps: number,
  frames: number,
  columns: number,
  rows: number,
];

const DEFAULTS = defaultSpriteSheetSettings(DEFAULT_VIEWPORT_VIEW, 2);

function settings([duration, fps, frames, columns, rows]: Timing): SpriteSheetSettings {
  return { ...DEFAULTS, duration, fps, frames, columns, rows };
}

function timing({ duration, fps, frames, columns, rows }: SpriteSheetSettings): Timing {
  return [duration, fps, frames, columns, rows];
}

const SECOND: Timing = [1, 30, 30, 6, 5];

describe("a change of the sprite sheet settings", () => {
  it.each<[string, Timing, Partial<SpriteSheetSettings>, Timing]>([
    ["the duration keeps the FPS", SECOND, { duration: 2 }, [2, 30, 60, 8, 8]],
    ["the FPS keeps the duration", SECOND, { fps: 12 }, [1, 12, 12, 4, 3]],
    ["the frames set the FPS", SECOND, { frames: 16 }, [1, 16, 16, 4, 4]],
    ["the columns set the rows", SECOND, { columns: 8 }, [1, 30, 30, 8, 4]],
    ["the rows set the columns", SECOND, { rows: 3 }, [1, 30, 30, 10, 3]],
    ["a grid that still fits stays", [1, 30, 30, 8, 4], { frames: 32 }, [1, 32, 32, 8, 4]],
    ["an empty row changes the grid", [1, 30, 30, 8, 4], { frames: 24 }, [1, 24, 24, 5, 5]],
    ["a full sheet cuts the frames", SECOND, { duration: 10 }, [10, 30, 256, 16, 16]],
    ["a narrow grid cuts the frames", [2, 30, 60, 8, 8], { columns: 2 }, [2, 30, 32, 2, 16]],
    ["at least one frame is left", SECOND, { duration: 0.05, fps: 1 }, [0.05, 1, 1, 1, 1]],
    [
      "the frames and the FPS set the duration",
      SECOND,
      { frames: 10, fps: 5, columns: 8, rows: 8 },
      [2, 5, 10, 8, 8],
    ],
    ["another setting changes none", [1, 30, 10, 8, 8], { size: 512 }, [1, 30, 10, 8, 8]],
  ])("%s", (_, before, patch, after) => {
    const changed = patchedSpriteSheet(settings(before), patch);
    expect(timing(changed)).toEqual(after);
    expect(spriteSheetProblem(changed)).toBeUndefined();
  });

  it("comes back from a drag over the limits", () => {
    let dragged = settings(SECOND);
    for (const duration of [1.01, 1.33, 40, 0.05, 1]) {
      dragged = patchedSpriteSheet(dragged, { duration });
    }
    expect(timing(dragged)).toEqual(SECOND);
    for (const columns of [3, 1, 6]) {
      dragged = patchedSpriteSheet(dragged, { columns });
    }
    expect(timing(dragged)).toEqual(SECOND);
  });

  it("tells the FPS a limited sheet is left with", () => {
    expect(spriteSheetFps(settings(SECOND))).toBe(30);
    expect(spriteSheetFps(patchedSpriteSheet(settings(SECOND), { duration: 10 }))).toBe(25.6);
  });

  it("leaves an unsound value to be refused", () => {
    const refused = (patch: object): string | undefined =>
      spriteSheetProblem(patchedSpriteSheet(DEFAULTS, patch));
    expect(refused({ fps: "x" })).toMatch(/fps/);
    expect(refused({ columns: 0 })).toMatch(/columns/);
    expect(refused({ frames: 300 })).toMatch(/frames|columns/);
    expect(refused({ frames: 20, columns: 2, rows: 2 })).toMatch(/frames/);
  });
});
