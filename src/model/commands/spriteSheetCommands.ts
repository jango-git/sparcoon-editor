import type { SpriteSheetSettings } from "../../domain/spriteSheet";
import type { Store } from "../store";

/** Sets what the project's sprite sheet bake is set to. */
export function setSpriteSheet(store: Store, spriteSheet: SpriteSheetSettings): void {
  store.commit({ ...store.getSource(), spriteSheet }, "view");
}

/** Sets it as a step of a gesture, which {@link setSpriteSheet} ends as one undo step. */
export function setSpriteSheetLive(store: Store, spriteSheet: SpriteSheetSettings): void {
  store.commitLive({ ...store.getSource(), spriteSheet }, "view");
}
