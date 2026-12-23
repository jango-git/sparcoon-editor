/** The project's sprite sheet settings: read with defaults while it has none, changed when sound. */

import {
  defaultSpriteSheetSettings,
  readSpriteSheetSettings,
  spriteSheetProblem,
  type SpriteSheetSettings,
} from "../domain/spriteSheet";
import { patchedSpriteSheet } from "../domain/spriteSheetPatch";
import type { ViewportView } from "../domain/viewportView";
import { setSpriteSheet, setSpriteSheetLive } from "./commands";
import type { Store } from "./store";

export class ProjectSpriteSheet {
  constructor(
    private readonly store: Store,
    private readonly viewportView: () => ViewportView,
  ) {}

  public get(): SpriteSheetSettings {
    return this.store.getSource().spriteSheet ?? this.defaults();
  }

  /** Settings for the viewport's camera as it is now, over the whole timeline. */
  public defaults(): SpriteSheetSettings {
    return defaultSpriteSheetSettings(
      this.viewportView(),
      this.store.getSource().timeline.duration,
    );
  }

  /**
   * Saves the settings with `patch` over them, or returns what makes them unsound. A `live` change is
   * a step of a gesture, and makes no undo step.
   */
  public change(patch: Partial<SpriteSheetSettings>, live = false): string | undefined {
    const settings = patchedSpriteSheet(this.get(), patch);
    const sound = readSpriteSheetSettings(settings);
    if (sound === undefined) {
      return spriteSheetProblem(settings);
    }
    (live ? setSpriteSheetLive : setSpriteSheet)(this.store, sound);
    return undefined;
  }

  /** Returns the settings, saving the defaults first when the project has none. */
  public saved(): SpriteSheetSettings {
    if (this.store.getSource().spriteSheet === undefined) {
      setSpriteSheet(this.store, this.defaults());
    }
    return this.get();
  }
}
