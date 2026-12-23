/**
 * Frames laid out as a sprite sheet: the same crop of each scaled into its cell and written with
 * straight alpha. The sheet has one additivity `s` for all of its pixels, so a pixel of opacity `o`
 * hides `o * (1 - s)` of the background.
 */

import type { PixelBox } from "../util/pixelBox";
import { CHANNELS } from "../util/pixelChannels";
import type { RgbaImage } from "../util/png";
import { straightOpacity } from "../util/premultipliedImage";
import { TaskClock, type TaskProgress } from "../util/taskClock";
import type { SpriteSheetSettings } from "./spriteSheet";
import {
  type CellSamples,
  cellSamples,
  scaledToCell,
  spreadUnderTransparency,
} from "./spriteSheetCell";
import { isEmptyFrame, touchesFrameEdge, type TrimmedFrame } from "./spriteSheetFrames";
import { SheetLight } from "./spriteSheetLight";
import { flatNormals, weightedNormals, writeNormals } from "./spriteSheetNormals";

export interface SpriteSheet {
  /** With straight alpha. */
  readonly color: RgbaImage;
  /** Opaque and laid out as `color`: the tangent-space normals of a plane facing the camera.
   *  Absent when the frames have none. */
  readonly normals: RgbaImage | undefined;
  /** The light of every pixel. */
  readonly light: SheetLight;
  readonly warnings: readonly SpriteSheetWarning[];
}

export type SpriteSheetWarning =
  /** The effect reaches the edge of the camera's view, so it may be cut there. */
  | "clipped"
  /** The effect takes fewer pixels of the view than a cell has. */
  | "enlarged"
  /** Something is still drawn in the last frame, so it disappears at once. */
  | "unfinished";

/** Lays `frames` out in a sheet, `crop` of each in its cell. */
export async function composeSpriteSheet(
  settings: SpriteSheetSettings,
  frames: readonly TrimmedFrame[],
  crop: PixelBox,
  progress: TaskProgress = {},
): Promise<SpriteSheet> {
  const clock = new TaskClock(progress);
  const writer = new SpriteSheetWriter(settings, crop);
  for (const [index, frame] of frames.entries()) {
    writer.write(index, frame);
    await clock.tick((index + 1) / frames.length);
  }
  const { size } = settings;
  const { color, normals, light } = writer;
  const last = frames[frames.length - 1];
  const found: readonly (readonly [SpriteSheetWarning, boolean])[] = [
    ["clipped", frames.some(touchesFrameEdge)],
    ["enlarged", crop.width < size / settings.columns],
    ["unfinished", last !== undefined && !isEmptyFrame(last)],
  ];
  return {
    color: { width: size, height: size, pixels: color },
    normals: normals === undefined ? undefined : { width: size, height: size, pixels: normals },
    light,
    warnings: found.filter(([, holds]) => holds).map(([warning]) => warning),
  };
}

/** Writes frames into the cells of a sheet, one at a time. */
class SpriteSheetWriter {
  public readonly color: Uint8Array<ArrayBuffer>;
  public normals: Uint8Array<ArrayBuffer> | undefined = undefined;
  /** The light of every written pixel. */
  public readonly light = new SheetLight();

  constructor(
    private readonly settings: SpriteSheetSettings,
    private readonly crop: PixelBox,
  ) {
    this.color = new Uint8Array(settings.size * settings.size * CHANNELS);
  }

  public write(index: number, frame: TrimmedFrame): void {
    if (isEmptyFrame(frame)) {
      return;
    }
    const { box, pixels, normals } = frame;
    const { size } = this.settings;
    const cell = cellSamples(this.settings, this.crop, index, box);
    this.writeColor(cell, scaledToCell(pixels, box, cell));
    const written = [this.color];
    if (normals !== undefined) {
      this.normals ??= flatNormals(size);
      const weighted = scaledToCell(weightedNormals(pixels, normals), box, cell);
      writeNormals(this.normals, size, cell, weighted);
      written.push(this.normals);
    }
    spreadUnderTransparency(this.color, written, size, cell);
  }

  /** Writes the premultiplied `light` of a cell as straight alpha. */
  private writeColor({ across, down }: CellSamples, light: Float32Array): void {
    const { size } = this.settings;
    let from = 0;
    for (const { target: row } of down) {
      for (const { target: column } of across) {
        const red = light[from] as number;
        const green = light[from + 1] as number;
        const blue = light[from + 2] as number;
        const coverage = light[from + 3] as number;
        from += CHANNELS;
        const opacity = straightOpacity(red, green, blue, coverage);
        this.light.add(red, green, blue, opacity, coverage);
        const alpha = Math.round(opacity);
        if (alpha === 0) {
          continue;
        }
        const at = (row * size + column) * CHANNELS;
        this.color[at] = Math.round((red / opacity) * 255);
        this.color[at + 1] = Math.round((green / opacity) * 255);
        this.color[at + 2] = Math.round((blue / opacity) * 255);
        this.color[at + 3] = alpha;
      }
    }
  }
}
