/** A baked sprite sheet, how one and its camera are asked for, and why one may not come out. */

import type { SpriteSheetSettings } from "../domain/spriteSheet";
import type { SeparateLightingWarning } from "../domain/spriteSheetLighting";
import type { SpriteSheetMotion } from "../domain/spriteSheetMotion";
import type { SpriteSheet, SpriteSheetWarning } from "../domain/spriteSheetPixels";
import type { ViewportView } from "../domain/viewportView";
import type { TaskProgress } from "../util/taskClock";

/** What may be wrong with a bake: of the sheet itself, or of leaving its light to another project. */
export type SpriteSheetBakeWarning = SpriteSheetWarning | SeparateLightingWarning;

export interface SpriteSheetBake extends Omit<SpriteSheet, "warnings"> {
  readonly settings: SpriteSheetSettings;
  /** Found whether or not the settings ask for it. Absent when there is one frame. */
  readonly motion: SpriteSheetMotion | undefined;
  readonly warnings: readonly SpriteSheetBakeWarning[];
  /** The plane that shows a cell at its true size. Absent when the effect's origin is not in front
   *  of the camera. */
  readonly planeSize: readonly [number, number] | undefined;
  /** From the effect's origin to that plane's center, in world units. */
  readonly offset: readonly [number, number, number] | undefined;
}

export type SpriteSheetBakeProblem =
  /** No frame shows anything. */
  | "empty"
  /** The project was edited during the bake. */
  | "edited"
  /** Another bake holds the viewport. */
  | "busy";

export class SpriteSheetBakeError extends Error {
  constructor(public readonly problem: SpriteSheetBakeProblem) {
    super(`The sprite sheet was not baked: ${problem}`);
    this.name = "SpriteSheetBakeError";
  }
}

/** Bakes the project as it stands. Rejects with a {@link SpriteSheetBakeError}, or as stopped. */
export type BakeSpriteSheet = (
  settings: SpriteSheetSettings,
  progress?: TaskProgress,
) => Promise<SpriteSheetBake>;

/**
 * Finds the view that shows all the bake would draw, from the side the camera of the settings looks
 * from. Rejects as a bake does.
 */
export type FitBakeCamera = (
  settings: SpriteSheetSettings,
  progress?: TaskProgress,
) => Promise<ViewportView>;
