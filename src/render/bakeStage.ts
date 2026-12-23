/** The viewport shown from the camera of a sprite sheet bake, which the user moves there. */

import type { Object3D } from "three";

import type { SpriteSheetSettings } from "../domain/spriteSheet";
import { isSameView, type ViewportView } from "../domain/viewportView";
import type { SceneCoordinator } from "./sceneCoordinator";
import { type OrbitLimits, ViewportNavigation } from "./viewportNavigation";

/** The camera may come close to a small effect and look at one from below. */
export const BAKE_CAMERA_LIMITS: OrbitLimits = {
  minDistance: 0.2,
  maxDistance: 60,
  maxPolarAngle: Math.PI,
};

/** What the stage shows: the bake's camera, the objects drawn, and the scene when it cuts them. */
export type BakeStageShot = Pick<SpriteSheetSettings, "camera" | "leftOut" | "cutByScene">;

export interface BakeStage {
  show(shot: BakeStageShot): void;
  /** Whether the pointer and the wheel move the camera. */
  setMovable(movable: boolean): void;
  /** Takes the viewport back to its panel. */
  close(): void;
}

export interface BakeStageOptions {
  /** Where the viewport is shown. */
  readonly host: HTMLElement;
  /** Called with the view as the user moves the camera, and a last time once the move `isOver`. */
  readonly onMove: (view: ViewportView, isOver: boolean) => void;
  /** The objects not to draw when the bake leaves out those of the ids `leftOut`. */
  readonly hidden: (leftOut: readonly string[]) => readonly Object3D[];
}

export function openBakeStage(
  coordinator: Pick<SceneCoordinator, "navigation" | "setStage">,
  shot: BakeStageShot,
  { host, onMove, hidden }: BakeStageOptions,
): BakeStage {
  const navigation = new ViewportNavigation(host, BAKE_CAMERA_LIMITS);
  navigation.setTouchpad(coordinator.navigation.isTouchpad);
  let shown = shot;
  navigation.setView(shot.camera);
  navigation.onUserMove((camera, isOver) => {
    shown = { ...shown, camera };
    onMove(camera, isOver);
  });
  coordinator.setStage({
    host,
    navigation,
    hidden: () => hidden(shown.leftOut),
    showsScene: () => shown.cutByScene,
  });
  return {
    show: (next): void => {
      const hasMoved = !isSameView(next.camera, shown.camera);
      shown = next;
      if (hasMoved) {
        navigation.setView(next.camera);
      }
    },
    setMovable: (movable) => navigation.setEnabled(movable),
    close: (): void => {
      coordinator.setStage(undefined);
      navigation.dispose();
    },
  };
}
