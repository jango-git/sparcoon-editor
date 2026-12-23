/**
 * Bakes the previewed effect into a sprite sheet: holds the viewport at the bake's camera, replays
 * the timeline and shoots every frame. One replay gives both the crop and the frames, since spawn
 * randomness differs between two replays.
 */

import { spriteSheetCrop, trimFrame } from "../domain/spriteSheetFrames";
import { separateLightingWarnings } from "../domain/spriteSheetLighting";
import { spriteSheetMotion } from "../domain/spriteSheetMotion";
import { composeSpriteSheet } from "../domain/spriteSheetPixels";
import { drawnRenderGraphs } from "../model/drawnGraphs";
import { type BakeSpriteSheet, SpriteSheetBakeError } from "../model/spriteSheetBake";
import type { Store } from "../model/store";
import { progressPart } from "../util/taskClock";
import type { PreviewTakeover } from "./previewTakeover";
import { spriteSheetPlacement } from "./spriteSheetPlacement";

/** The height the frames are shot at, in pixels. */
const FRAME_HEIGHT = 1024;
/** The shares of the bake done once the frames are shot and once the sheet is written. The rest is
 *  finding the motion. */
const SHOT = 0.8;
const WRITTEN = 0.9;

export function createSpriteSheetBaker(store: Store, takeover: PreviewTakeover): BakeSpriteSheet {
  return (settings, { signal: stop, onProgress } = {}) =>
    takeover.run(async (signal) => {
      const progress = { signal, onProgress };
      const { leftOut, cutByScene, normals } = settings;
      const { frames, camera, origin } = await takeover.shootFrames(
        settings,
        FRAME_HEIGHT,
        progressPart(progress, 0, SHOT),
        (set) => {
          const shot = set.viewport.shoot({ leftOut: set.leftOut, cutByScene, normals });
          return trimFrame(shot.color, shot.normals);
        },
      );
      const crop = spriteSheetCrop(frames, settings);
      const [first] = frames;
      if (crop === undefined || first === undefined) {
        throw new SpriteSheetBakeError("empty");
      }
      const placement = spriteSheetPlacement(camera, crop, first.width, first.height, origin);
      const lightingWarnings = normals
        ? separateLightingWarnings(drawnRenderGraphs(store.getSource().scene, leftOut))
        : [];
      const sheet = await composeSpriteSheet(
        settings,
        frames,
        crop,
        progressPart(progress, SHOT, WRITTEN),
      );
      const motion = await spriteSheetMotion(
        settings,
        sheet.color,
        progressPart(progress, WRITTEN, 1),
      );
      return {
        ...sheet,
        warnings: [...sheet.warnings, ...lightingWarnings],
        settings,
        motion,
        planeSize: placement?.planeSize,
        offset: placement?.offset,
      };
    }, stop);
}
