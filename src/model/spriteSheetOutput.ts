/** What a bake gives under the project's settings: images, warnings and numbers for a material. */

import type { SpriteSheetSettings } from "../domain/spriteSheet";
import {
  SpriteSheetImageMaker,
  type SpriteSheetImages,
  type SpriteSheetImageWarning,
} from "../domain/spriteSheetImages";
import type { SpriteSheetMotion, SpriteSheetMotionWarning } from "../domain/spriteSheetMotion";
import type { SpriteSheetBake, SpriteSheetBakeWarning } from "./spriteSheetBake";

export interface SpriteSheetOutput
  extends
    Omit<SpriteSheetImages, "warnings">,
    Pick<SpriteSheetBake, "settings" | "planeSize" | "offset"> {
  /** Absent when switched off, or when there is one frame. */
  readonly motion: SpriteSheetMotion | undefined;
  /** The motion to compare the ways to play the sheet by, there also when `motion` is off. */
  readonly playedMotion: SpriteSheetMotion | undefined;
  readonly warnings: readonly SpriteSheetOutputWarning[];
}

export type SpriteSheetOutputWarning =
  SpriteSheetBakeWarning | SpriteSheetImageWarning | SpriteSheetMotionWarning;

/** The warnings about the color alone. */
const COLOR_WARNINGS: ReadonlySet<SpriteSheetBakeWarning> = new Set(["glow", "recolored"]);

/** A bake, and what it gives as the switches of the images change. */
export class BakedSpriteSheet {
  private readonly images: SpriteSheetImageMaker;

  constructor(private readonly bake: SpriteSheetBake) {
    this.images = new SpriteSheetImageMaker(bake);
  }

  /** What the bake gives under `settings`, which ask for the same shot. */
  public output(settings: SpriteSheetSettings): SpriteSheetOutput {
    const { motion: playedMotion, planeSize, offset, warnings } = this.bake;
    const motion = settings.motion ? playedMotion : undefined;
    const images = this.images.make(settings);
    return {
      ...images,
      settings,
      motion,
      playedMotion,
      planeSize,
      offset,
      warnings: [
        ...warnings.filter((warning) => settings.color || !COLOR_WARNINGS.has(warning)),
        ...images.warnings,
        ...(motion?.warnings ?? []),
      ],
    };
  }
}
