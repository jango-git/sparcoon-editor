/**
 * The editor's ambient services (long-lived stores + focus/hotkey plumbing) bundled into one object
 * so constructors take a single `context` param instead of threading each service separately. Holds
 * only process-wide singletons - never panel-local/render-layer objects; `graphView` (Render vs
 * Behavior) is workspace-scoped and stays owned by the app shell, not here.
 */

import type { SelectionStore } from "../model/selectionStore";
import type { BakeSpriteSheet, FitBakeCamera } from "../model/spriteSheetBake";
import type { Store } from "../model/store";
import type { TransportStore } from "../model/transport";
import type { BakeStage, BakeStageOptions, BakeStageShot } from "../render/bakeStage";
import type { GizmoSettingsStore } from "../settings/gizmoSettings";
import type { PreviewSettingsStore } from "../settings/previewSettings";
import type { HotkeyRouter } from "./focus/hotkeyRouter";
import type { PanelFocus } from "./focus/panelFocus";
import type { PanelFocusTracker } from "./focus/panelFocusTracker";
import type { InputModeState } from "./inputMode";
import type { PreviewQualityState } from "./previewQuality";
import type { PreviewViewModeState } from "./previewViewMode";
import type { ViewportCamera } from "./viewportCamera";

export interface EditorContext {
  readonly store: Store;
  readonly transport: TransportStore;
  readonly router: HotkeyRouter;
  readonly panelFocus: PanelFocus;
  readonly panelFocusTracker: PanelFocusTracker;
  /** The transform selection (gizmo/hotkey target): the VFX group or one emitter. */
  readonly selection: SelectionStore;
  readonly inputMode: InputModeState;
  readonly previewSettings: PreviewSettingsStore;
  /** The quality level the preview plays at (the runtime's `fxSetQuality`). */
  readonly previewQuality: PreviewQualityState;
  /** What the viewport shows: the shaded frame or an overdraw view. */
  readonly viewMode: PreviewViewModeState;
  readonly gizmoSettings: GizmoSettingsStore;
  /** The viewport camera's view, saved into the project file. */
  readonly camera: ViewportCamera;
  readonly bakeSpriteSheet: BakeSpriteSheet;
  readonly fitBakeCamera: FitBakeCamera;
  /** Moves the viewport to another place, where it shows what the camera of a bake sees. */
  readonly openBakeStage: (
    shot: BakeStageShot,
    options: Omit<BakeStageOptions, "hidden">,
  ) => BakeStage;
}
