/** The viewport as the camera of a bake sees it: the user moves the camera in it, and the buttons
 *  over it play the effect and place the camera. */

import { t } from "../i18n";
import type { SpriteSheetSession, SpriteSheetState } from "../model/spriteSheetSession";
import type { TransportStore } from "../model/transport";
import type { BakeStage } from "../render/bakeStage";
import { bakerButton, overlayCard, runButton } from "./bakerLayout";
import { createElement } from "./dom";
import type { EditorContext } from "./editorContext";
import { controlIcons, viewportIcons } from "./icons";
import { setOutlineIcon, setOutlineLabel } from "./outlineButton";

export class BakeCameraView {
  public readonly element: HTMLElement;

  /** Takes the viewport's canvas, and the pointer on it. */
  private readonly host = createElement("div", { className: "baker__stage" });
  private readonly playButton = bakerButton(
    controlIcons.play,
    "spriteSheet.play",
    "spriteSheet.playTip",
  );
  private readonly fit = runButton(
    viewportIcons.fit,
    "spriteSheet.fitCamera",
    "spriteSheet.fitCameraTip",
    { start: () => void this.session.fitCamera(), stop: () => this.session.stop() },
  );
  private readonly fromViewport = bakerButton(
    viewportIcons.camera,
    "spriteSheet.fromViewport",
    "spriteSheet.fromViewportTip",
  );
  private stage: BakeStage | undefined = undefined;
  private shownPlaying = false;

  constructor(
    private readonly session: SpriteSheetSession,
    private readonly transport: TransportStore,
    private readonly openStage: EditorContext["openBakeStage"],
  ) {
    const buttons = createElement("div", { className: "baker__toolbar" }, [
      this.playButton,
      this.fit.element,
      this.fromViewport,
    ]);
    this.element = createElement("div", { className: "baker__camera" }, [
      this.host,
      overlayCard(buttons, "right"),
    ]);
    this.playButton.addEventListener("click", () => this.togglePlayback());
    this.fromViewport.addEventListener("click", () => session.takeViewportView());
    transport.subscribe(() => this.showPlayback());
    this.show(undefined);
  }

  /** Shows what the camera of `state` sees without the objects it leaves out, or nothing. */
  public show(state: SpriteSheetState | undefined): void {
    this.element.hidden = state === undefined;
    if (state === undefined) {
      this.stage?.close();
      this.stage = undefined;
      return;
    }
    const { settings, job } = state;
    if (this.stage === undefined) {
      this.stage = this.openStage(settings, {
        host: this.host,
        onMove: (camera, isOver) =>
          isOver ? this.session.endGesture() : this.session.setSettingsLive({ camera }),
      });
    } else {
      this.stage.show(settings);
    }
    this.stage.setMovable(job === undefined);
    this.fit.show(job?.kind === "fit" ? job.progress : undefined);
    this.fit.element.disabled = job?.kind === "bake";
    this.fromViewport.disabled = job !== undefined;
    /* Fitting looks at the effect from cameras of its own. */
    this.host.classList.toggle("baker__stage--blank", job?.kind === "fit");
    this.showPlayback();
  }

  private togglePlayback(): void {
    if (this.transport.isPlaying()) {
      this.transport.pause();
    } else {
      this.transport.stop();
      this.transport.play();
    }
  }

  private showPlayback(): void {
    this.playButton.disabled = this.transport.isDriven;
    const isPlaying = this.transport.isPlaying();
    if (isPlaying !== this.shownPlaying) {
      this.shownPlaying = isPlaying;
      setOutlineIcon(this.playButton, isPlaying ? controlIcons.pause : controlIcons.play);
      setOutlineLabel(this.playButton, t(isPlaying ? "spriteSheet.pause" : "spriteSheet.play"));
    }
  }
}
