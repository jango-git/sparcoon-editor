/**
 * The sprite sheet baker of the Content sheet: the project's bake settings, and a view of what the
 * bake's camera sees or of the baked sheet.
 */

import { SpriteSheetSession } from "../model/spriteSheetSession";
import { BakeCameraView } from "./bakeCameraView";
import { bakerBackButton, bakerButton, bakerLayout, runButton } from "./bakerLayout";
import { createPaletteAccess } from "./components/paletteAccess";
import { createElement } from "./dom";
import type { EditorContext } from "./editorContext";
import { actionIcons, assetIcons } from "./icons";
import { createSpriteSheetForm } from "./spriteSheetForm";
import { SpriteSheetObjects } from "./spriteSheetObjects";
import { SpriteSheetResult } from "./spriteSheetResult";
import { SpriteSheetView } from "./spriteSheetView";

export interface SpriteSheetScreen {
  readonly element: HTMLElement;
  open(): void;
  /** Stops a bake under way and drops the baked sheet. */
  close(): void;
}

/** `onBack` closes the screen and returns to the sheet's blocks. */
export function createSpriteSheetScreen(
  context: EditorContext,
  onBack: () => void,
): SpriteSheetScreen {
  const { store, camera } = context;
  const session = new SpriteSheetSession(
    store,
    () => camera.view,
    context.bakeSpriteSheet,
    context.fitBakeCamera,
  );
  const form = createSpriteSheetForm({
    onChange: (patch) => session.setSettings(patch),
    onLiveChange: (patch) => session.setSettingsLive(patch),
  });
  const objects = new SpriteSheetObjects((leftOut) => session.setSettings({ leftOut }));
  const result = new SpriteSheetResult(() => store.getSource().name);
  const view = new SpriteSheetView(
    createPaletteAccess(store),
    new BakeCameraView(session, context.transport, context.openBakeStage),
  );

  const reset = bakerButton(actionIcons.undo, "spriteSheet.reset", "spriteSheet.resetTip");
  reset.addEventListener("click", () => session.reset());
  const bake = runButton(assetIcons.spriteSheet, "spriteSheet.bake", "spriteSheet.bakeTip", {
    start: () =>
      void session.run().then((hasSheet) => {
        if (hasSheet) {
          view.showSheet();
        }
      }),
    stop: () => session.stop(),
  });
  const back = bakerBackButton("spriteSheet.backTip", onBack);

  session.subscribe(() => {
    const state = session.get();
    view.show(state);
    result.show(state);
    if (state !== undefined) {
      form.show(state.settings);
      objects.show(store.getSource().scene, state.settings.leftOut);
      bake.show(state.job?.kind === "bake" ? state.job.progress : undefined);
    }
  });

  return {
    element: bakerLayout({
      title: "spriteSheet.title",
      view: view.element,
      form: [form.element, objects.element],
      actions: [
        result.warnings,
        createElement("div", { className: "content-export__row" }, [reset, bake.element]),
        result.downloads,
      ],
      back,
    }),
    open: (): void => {
      view.showCamera();
      session.open();
    },
    close: () => session.close(),
  };
}
