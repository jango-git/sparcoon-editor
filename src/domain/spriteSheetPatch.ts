/**
 * Changes of the bake settings, the rest following them. The duration and the FPS give the number of
 * frames, and the grid is chosen to hold it. What a change sets itself is never adjusted.
 */

import { SPRITE_SHEET_GRID_LIMIT, type SpriteSheetSettings } from "./spriteSheet";

type Patch = Partial<SpriteSheetSettings>;
type Timing = Pick<SpriteSheetSettings, "duration" | "fps" | "frames">;
type Grid = Pick<SpriteSheetSettings, "columns" | "rows">;

/** `settings` with `patch` over them and what depends on it adjusted. */
export function patchedSpriteSheet(
  settings: SpriteSheetSettings,
  patch: Patch,
): SpriteSheetSettings {
  const timing = timingFor(settings, patch);
  return { ...settings, ...patch, ...timing, ...gridFor(settings, patch, timing.frames) };
}

/** The FPS a sheet has: the one asked for, or less when the grid cannot hold that many frames. */
export function spriteSheetFps({ duration, fps, frames }: Timing): number {
  return frames < framesFor(duration, fps) ? frames / duration : fps;
}

function timingFor(settings: SpriteSheetSettings, patch: Patch): Timing {
  const { frames } = patch;
  if (frames !== undefined) {
    const duration =
      patch.duration ?? (patch.fps === undefined ? settings.duration : frames / patch.fps);
    return { duration, fps: patch.fps ?? frames / duration, frames };
  }
  const { duration = settings.duration, fps = settings.fps } = patch;
  const isAffected = (["duration", "fps", "columns", "rows"] as const).some(
    (key) => patch[key] !== undefined,
  );
  return {
    duration,
    fps,
    frames: isAffected ? Math.min(framesFor(duration, fps), frameLimit(patch)) : settings.frames,
  };
}

/** The frames that take `duration` at `fps`, at least one. */
function framesFor(duration: number, fps: number): number {
  return Math.max(1, Math.round(duration * fps));
}

/** The most frames a grid can hold with the sides `patch` sets. */
function frameLimit({
  columns = SPRITE_SHEET_GRID_LIMIT,
  rows = SPRITE_SHEET_GRID_LIMIT,
}: Patch): number {
  return columns * rows;
}

/**
 * The grid for `frames`: a side that `patch` sets decides the other one. With neither set, the grid
 * of `settings` stays while it holds the frames without an empty row, and is else the one closest to
 * a square.
 */
function gridFor(settings: SpriteSheetSettings, patch: Patch, frames: number): Grid {
  const { columns, rows } = patch;
  if (columns !== undefined) {
    return { columns, rows: rows ?? sideFor(frames, columns) };
  }
  if (rows !== undefined) {
    return { columns: sideFor(frames, rows), rows };
  }
  const isKept =
    frames === settings.frames || settings.rows === Math.ceil(frames / settings.columns);
  if (isKept) {
    return { columns: settings.columns, rows: settings.rows };
  }
  const side = Math.ceil(Math.sqrt(frames));
  return { columns: side, rows: Math.ceil(frames / side) };
}

/** The side a grid needs beside one of `other` cells to hold `frames`. */
function sideFor(frames: number, other: number): number {
  return Math.min(Math.ceil(frames / other), SPRITE_SHEET_GRID_LIMIT);
}
