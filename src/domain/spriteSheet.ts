/**
 * What a sprite sheet bake is set to: the camera it is shot from, the objects and the time span it
 * holds, and the grid its frames are laid out in.
 */

import { isFiniteNumber, isRecord } from "../util/guards";
import { readViewportView, type ViewportView } from "./viewportView";

export interface SpriteSheetSettings {
  readonly camera: ViewportView;
  /** Ids of the emitters and meshes that simulate but are not drawn. */
  readonly leftOut: readonly string[];
  /** When the first frame is taken, in seconds of playback. May lie past the timeline's end. */
  readonly start: number;
  /** The seconds of playback the frames cover. */
  readonly duration: number;
  /** How many frames a second of playback is asked to take. `frames` is less than that gives when
   *  the grid cannot hold more. */
  readonly fps: number;
  /** The side of the square sheet, in pixels. */
  readonly size: SpriteSheetSize;
  readonly columns: number;
  readonly rows: number;
  /** How many cells hold a frame, from the top left, row by row. */
  readonly frames: number;
  /** Whether the preview scene hides what is behind it, and Depth Fade fades against it. */
  readonly cutByScene: boolean;
  /** Whether the bake gives the color. It has the preview's light, or none next to the normals. */
  readonly color: boolean;
  readonly colorAlpha: boolean;
  /** Whether the bake gives the normals. One of the two images is always on. */
  readonly normals: boolean;
  readonly normalsAlpha: boolean;
  /** Whether the bake gives the motion between the frames. */
  readonly motion: boolean;
}

/** Every setting, and whether the bake shoots or lays the frames out by it. The other ones only change
 *  what is made of a baked sheet. */
const IS_OF_SHOT: Readonly<Record<keyof SpriteSheetSettings, boolean>> = {
  camera: true,
  leftOut: true,
  start: true,
  duration: true,
  fps: false,
  size: true,
  columns: true,
  rows: true,
  frames: true,
  cutByScene: true,
  color: false,
  colorAlpha: false,
  normals: true,
  normalsAlpha: false,
  motion: false,
};

export const SPRITE_SHEET_KEYS = Object.keys(IS_OF_SHOT) as readonly (keyof SpriteSheetSettings)[];

const FLAGS = ["cutByScene", "color", "colorAlpha", "normals", "normalsAlpha", "motion"] as const;

export const SPRITE_SHEET_SIZES = [512, 1024, 2048, 4096] as const;
export type SpriteSheetSize = (typeof SPRITE_SHEET_SIZES)[number];

/** The most columns, and the most rows, of a sheet. */
export const SPRITE_SHEET_GRID_LIMIT = 16;
export const SPRITE_SHEET_START_LIMIT = 600;
export const SPRITE_SHEET_DURATION_RANGE = { min: 0.05, max: 60 } as const;
/** From one frame over the longest duration to a full sheet over the shortest. */
export const SPRITE_SHEET_FPS_RANGE = {
  min: 1 / SPRITE_SHEET_DURATION_RANGE.max,
  max: SPRITE_SHEET_GRID_LIMIT ** 2 / SPRITE_SHEET_DURATION_RANGE.min,
} as const;
const DEFAULT_SIDE = 8;

export function defaultSpriteSheetSettings(
  camera: ViewportView,
  duration: number,
): SpriteSheetSettings {
  const { min, max } = SPRITE_SHEET_DURATION_RANGE;
  const covered = Math.min(Math.max(duration, min), max);
  const frames = DEFAULT_SIDE * DEFAULT_SIDE;
  return {
    camera,
    leftOut: [],
    start: 0,
    duration: covered,
    fps: frames / covered,
    size: 2048,
    columns: DEFAULT_SIDE,
    rows: DEFAULT_SIDE,
    frames,
    cutByScene: false,
    color: true,
    colorAlpha: true,
    normals: false,
    normalsAlpha: false,
    motion: false,
  };
}

/** What makes `raw` unusable as settings, or `undefined` for sound ones. */
export function spriteSheetProblem(raw: object): string | undefined {
  const settings = raw as Record<keyof SpriteSheetSettings, unknown>;
  const { camera, start, duration, fps, size, columns, rows, frames, leftOut } = settings;
  if (readViewportView(camera) === undefined) {
    return "camera must be { position, target, fov }";
  }
  if (!Array.isArray(leftOut) || !leftOut.every((id) => typeof id === "string")) {
    return "leftOut must be an array of object ids";
  }
  const unsound = FLAGS.find((key) => typeof settings[key] !== "boolean");
  if (unsound !== undefined) {
    return `${unsound} must be a boolean`;
  }
  if (settings.color === false && settings.normals === false) {
    return "color or normals must be on";
  }
  if (!SPRITE_SHEET_SIZES.some((side) => side === size)) {
    return `size must be one of ${SPRITE_SHEET_SIZES.join(", ")}`;
  }
  if (!isWithin(start, 0, SPRITE_SHEET_START_LIMIT)) {
    return `start must be from 0 to ${String(SPRITE_SHEET_START_LIMIT)}`;
  }
  const { min, max } = SPRITE_SHEET_DURATION_RANGE;
  if (!isWithin(duration, min, max)) {
    return `duration must be from ${String(min)} to ${String(max)}`;
  }
  if (!isWithin(fps, SPRITE_SHEET_FPS_RANGE.min, SPRITE_SHEET_FPS_RANGE.max)) {
    return `fps must be from ${SPRITE_SHEET_FPS_RANGE.min.toFixed(3)} to ${String(SPRITE_SHEET_FPS_RANGE.max)}`;
  }
  if (!isCount(columns, SPRITE_SHEET_GRID_LIMIT) || !isCount(rows, SPRITE_SHEET_GRID_LIMIT)) {
    return `columns and rows must be integers from 1 to ${String(SPRITE_SHEET_GRID_LIMIT)}`;
  }
  if (!isCount(frames, columns * rows)) {
    return "frames must be an integer from 1 to columns * rows";
  }
  return undefined;
}

/** A copy of `raw` as settings, or `undefined` when any part of it is missing or unsound. */
export function readSpriteSheetSettings(raw: unknown): SpriteSheetSettings | undefined {
  if (!isRecord(raw) || spriteSheetProblem(raw) !== undefined) {
    return undefined;
  }
  const settings = Object.fromEntries(SPRITE_SHEET_KEYS.map((key) => [key, raw[key]]));
  return structuredClone(settings) as unknown as SpriteSheetSettings;
}

/** Whether a sheet has frames to go on to from others, and so motion between them. */
export function hasNextFrames({ frames }: Pick<SpriteSheetSettings, "frames">): boolean {
  return frames > 1;
}

/** Whether a bake of one of the settings serves the other. */
export function isSameShot(one: SpriteSheetSettings, other: SpriteSheetSettings): boolean {
  return SPRITE_SHEET_KEYS.every(
    (key) => !IS_OF_SHOT[key] || JSON.stringify(one[key]) === JSON.stringify(other[key]),
  );
}

/**
 * The playback time of each frame, as the Animated Texture node plays a sheet over a lifetime of
 * `duration`: frame `i` of `n` at `i / n` of it. None is earlier than `earliest`, before which
 * nothing has spawned.
 */
export function spriteSheetTimes(settings: SpriteSheetSettings, earliest: number): number[] {
  const { start, duration, frames } = settings;
  return Array.from({ length: frames }, (_, index) =>
    Math.max(earliest, start + (index / frames) * duration),
  );
}

function isWithin(value: unknown, min: number, max: number): value is number {
  return isFiniteNumber(value) && value >= min && value <= max;
}

function isCount(value: unknown, max: number): value is number {
  return Number.isInteger(value) && isWithin(value, 1, max);
}
