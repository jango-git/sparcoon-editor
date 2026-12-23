/**
 * The motion between the frames of a sheet: for every point of a frame, the way its content goes on
 * to the next one. Played with it, the content moves from frame to frame instead of fading over.
 */

import { FX_MOTION_PACKING } from "../engine/nodes-std/render/content";
import { type FlowField, type FlowImage, opticalFlow, warped } from "../util/opticalFlow";
import { CHANNELS } from "../util/pixelChannels";
import type { RgbaImage } from "../util/png";
import { TaskClock, type TaskProgress } from "../util/taskClock";
import { hasNextFrames, type SpriteSheetSettings } from "./spriteSheet";
import { type AxisSample, axisSamples } from "./spriteSheetCell";

export interface SpriteSheetMotion {
  /**
   * Opaque and laid out as the sheet, on fewer pixels. Red goes right and green up, from
   * `-strength` at 1 through none at 128 to `strength` at 255. The last frame has none.
   */
  readonly image: RgbaImage;
  /** The longest way along one axis, in percent of the sheet's side. */
  readonly strength: number;
  readonly warnings: readonly SpriteSheetMotionWarning[];
}

/** The motion does not take some frames to the next ones, so they show doubled between the two. */
export type SpriteSheetMotionWarning = "mismatched";

/** The side a frame is compared on, in pixels. */
const COMPARED_SIDE = 128;
/** The least pixels a cell has in the motion image. Its sides are powers of two. */
const CELL_SIDE = 32;
/** The difference between the frames brought together, as a share of their light, that shows. */
const MISMATCH_LIMIT = 0.25;

type Grid = Pick<SpriteSheetSettings, "columns" | "rows" | "frames">;

/** Finds the motion in `color`, the straight-alpha sheet of `grid`. A single frame has none. */
export async function spriteSheetMotion(
  grid: Grid,
  color: RgbaImage,
  progress: TaskProgress = {},
): Promise<SpriteSheetMotion | undefined> {
  if (!hasNextFrames(grid)) {
    return undefined;
  }
  const { frames } = grid;
  const clock = new TaskClock(progress);
  const vectors = new MotionVectors(grid);
  const match = new FrameMatch();
  let frame = comparedFrame(color, grid, 0);
  for (let index = 1; index < frames; index += 1) {
    const next = comparedFrame(color, grid, index);
    if (hasContent(frame) && hasContent(next)) {
      const flow = opticalFlow(frame, next);
      match.add(frame, next, flow);
      vectors.write(index - 1, flow);
    }
    frame = next;
    await clock.tick(index / frames);
  }
  return { ...vectors.packed(), warnings: match.isLoose() ? ["mismatched"] : [] };
}

/** The vectors of every frame on the pixels of the motion image, in percent of the sheet's side. */
class MotionVectors {
  private readonly width: number;
  private readonly height: number;
  private readonly right: Float32Array;
  private readonly up: Float32Array;

  constructor(private readonly grid: Grid) {
    this.width = powerOfTwo(grid.columns * CELL_SIDE);
    this.height = powerOfTwo(grid.rows * CELL_SIDE);
    this.right = new Float32Array(this.width * this.height);
    this.up = new Float32Array(this.width * this.height);
  }

  /** Writes `flow` into cell `index`, no vector longer than keeps a frame's reads in its cell. */
  public write(index: number, flow: FlowField): void {
    const { columns, rows } = this.grid;
    const across = cellAxis(index % columns, this.width / columns);
    const down = cellAxis(Math.floor(index / columns), this.height / rows);
    for (const { sample: row, limit: limitDown } of down) {
      for (const { sample: column, limit: limitAcross } of across) {
        const at = row.target * this.width + column.target;
        const x = average(flow.x, flow.side, column, row) / flow.side;
        const y = average(flow.y, flow.side, column, row) / flow.side;
        this.right[at] = (100 * clamped(x, limitAcross)) / columns;
        this.up[at] = (-100 * clamped(y, limitDown)) / rows;
      }
    }
  }

  public packed(): Pick<SpriteSheetMotion, "image" | "strength"> {
    const { width, height, right, up } = this;
    let longest = 0;
    for (let at = 0; at < right.length; at += 1) {
      longest = Math.max(longest, Math.abs(right[at] as number), Math.abs(up[at] as number));
    }
    /* Rounded up to what the number fields show. */
    const strength = Math.ceil(longest * 1000) / 1000;
    const { still, reach } = FX_MOTION_PACKING;
    const scale = strength > 0 ? reach / strength : 0;
    const pixels = new Uint8Array(width * height * CHANNELS);
    for (let at = 0; at < right.length; at += 1) {
      pixels[at * CHANNELS] = still + Math.round((right[at] as number) * scale);
      pixels[at * CHANNELS + 1] = still + Math.round((up[at] as number) * scale);
      pixels[at * CHANNELS + 3] = 255;
    }
    return { image: { width, height, pixels }, strength };
  }
}

/** How well the frames match once the motion has brought each two of them together. */
class FrameMatch {
  private difference = 0;
  private content = 0;

  public add(frame: FlowImage, next: FlowImage, flow: FlowField): void {
    const near = warped(frame, flow, -0.5);
    const far = warped(next, flow, 0.5);
    near.channels.forEach((plane, channel) => {
      const other = far.channels[channel] as Float32Array;
      for (let at = 0; at < plane.length; at += 1) {
        const one = plane[at] as number;
        const two = other[at] as number;
        this.difference += (one - two) ** 2;
        this.content += (one * one + two * two) / 2;
      }
    });
  }

  public isLoose(): boolean {
    return this.difference > this.content * MISMATCH_LIMIT ** 2;
  }
}

/** The opacity and the light of a cell. */
function comparedFrame({ width, height, pixels }: RgbaImage, grid: Grid, index: number): FlowImage {
  const { columns, rows } = grid;
  const cellWidth = width / columns;
  const cellHeight = height / rows;
  const across = axisSamples(0, COMPARED_SIDE, (index % columns) * cellWidth, cellWidth, width);
  const down = axisSamples(
    0,
    COMPARED_SIDE,
    Math.floor(index / columns) * cellHeight,
    cellHeight,
    height,
  );
  const opacity = new Float32Array(COMPARED_SIDE * COMPARED_SIDE);
  const light = new Float32Array(COMPARED_SIDE * COMPARED_SIDE);
  let to = 0;
  for (const row of down) {
    for (const column of across) {
      for (let y = 0; y < row.weights.length; y += 1) {
        for (let x = 0; x < column.weights.length; x += 1) {
          const at = ((row.first + y) * width + column.first + x) * CHANNELS;
          const alpha = pixels[at + 3] as number;
          if (alpha === 0) {
            continue;
          }
          const share = ((row.weights[y] as number) * (column.weights[x] as number) * alpha) / 255;
          opacity[to] = (opacity[to] as number) + share;
          light[to] =
            (light[to] as number) +
            (share *
              (0.3 * (pixels[at] as number) +
                0.6 * (pixels[at + 1] as number) +
                0.1 * (pixels[at + 2] as number))) /
              255;
        }
      }
      to += 1;
    }
  }
  return { side: COMPARED_SIDE, channels: [opacity, light] };
}

function hasContent({ channels: [opacity] }: FlowImage): boolean {
  return opacity?.some((value) => value > 0) ?? false;
}

/** The pixels of a cell along one axis, each with the longest vector it may hold, as a share of the
 *  cell. The pixels at its borders hold none, so filtering with the next cell gives none there. */
function cellAxis(
  cell: number,
  length: number,
): readonly { readonly sample: AxisSample; readonly limit: number }[] {
  const start = cell * length;
  return axisSamples(start, length, 0, COMPARED_SIDE, COMPARED_SIDE).map((sample) => {
    const along = (sample.target + 0.5 - start) / length;
    return { sample, limit: Math.max(0, Math.min(along, 1 - along) - 1 / length) };
  });
}

function average(plane: Float32Array, side: number, column: AxisSample, row: AxisSample): number {
  let sum = 0;
  for (let y = 0; y < row.weights.length; y += 1) {
    for (let x = 0; x < column.weights.length; x += 1) {
      sum +=
        (row.weights[y] as number) *
        (column.weights[x] as number) *
        (plane[(row.first + y) * side + column.first + x] as number);
    }
  }
  return sum;
}

function clamped(value: number, limit: number): number {
  return Math.min(limit, Math.max(-limit, value));
}

function powerOfTwo(least: number): number {
  return 2 ** Math.ceil(Math.log2(least));
}
