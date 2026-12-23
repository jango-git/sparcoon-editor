/** Another place to show the viewport in than its panel, with a camera of its own and no gizmos. */

import type { Object3D } from "three";

import type { ViewportNavigation } from "./viewportNavigation";

export interface ViewportStage {
  /** Holds the canvas while the viewport is shown here. */
  readonly host: HTMLElement;
  /** Moves the camera the viewport is drawn from here. */
  readonly navigation: ViewportNavigation;
  /** What is not drawn here. Asked before each frame. */
  readonly hidden: () => readonly Object3D[];
  /** Whether the scene around the effect is drawn here. Asked before each frame. */
  readonly showsScene: () => boolean;
}
