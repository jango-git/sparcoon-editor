/** The view of the sprite sheet screen: what the bake's camera sees, or the baked frames over a
 *  picked color, and a line on what comes next. */

import { t, type TKey } from "../i18n";
import type { SpriteSheetOutput } from "../model/spriteSheetOutput";
import type { SpriteSheetState } from "../model/spriteSheetSession";
import {
  type SpriteSheetPart,
  type SpriteSheetPlayback,
  SpriteSheetPlayer,
} from "../render/spriteSheetPlayer";
import { cssRgba, linearToSrgbRgba, type Rgba, srgbToLinearRgba } from "../util/color";
import type { BakeCameraView } from "./bakeCameraView";
import { overlayCard, overlayField } from "./bakerLayout";
import { ColorPicker, type PaletteAccess } from "./components/colorPicker";
import { createSegmentedControl } from "./components/segmentedControl";
import { createElement } from "./dom";
import { SpriteSheetFacts } from "./spriteSheetFacts";

const FAILURE_KEYS: Readonly<Record<NonNullable<SpriteSheetState["failure"]>, TKey>> = {
  empty: "spriteSheet.failedEmpty",
  edited: "spriteSheet.failedEdited",
  busy: "spriteSheet.failedBusy",
  failed: "spriteSheet.failed",
};

/** What the view can show, by the names of its switch. */
type Picture = "camera" | SpriteSheetPart;

const PICTURE_KEYS: Readonly<Record<Picture, TKey>> = {
  camera: "spriteSheet.camera",
  color: "spriteSheet.color",
  normals: "spriteSheet.normals",
};

const PLAYBACKS: readonly (readonly [SpriteSheetPlayback, TKey, TKey])[] = [
  ["frames", "spriteSheet.playFrames", "spriteSheet.playFramesTip"],
  ["crossFade", "spriteSheet.playCrossFade", "spriteSheet.playCrossFadeTip"],
  ["motion", "spriteSheet.playMotion", "spriteSheet.playMotionTip"],
];

/** The color behind the frames until another is picked: a dark gray, in linear light. */
const DEFAULT_BACKGROUND: Rgba = srgbToLinearRgba([0.16, 0.16, 0.16, 1]);

export class SpriteSheetView {
  public readonly element: HTMLElement;

  private readonly stage = createElement("div", { className: "baker__stage" });
  private readonly player = new SpriteSheetPlayer(this.stage);
  private readonly facts = new SpriteSheetFacts();
  private readonly message = createElement("div", { className: "viewport-card baker__status" });
  private readonly pictures = createElement("div");
  private readonly playback = createSegmentedControl<SpriteSheetPlayback>(
    PLAYBACKS.map(([key, label, tip]) => ({ key, label: t(label), description: t(tip) })),
    "crossFade",
    (next) => this.pickPlayback(next),
  );
  private readonly picturesCard = overlayCard(
    createElement("div", { className: "baker__pictures" }, [this.pictures, this.playback.element]),
    "left",
  );
  /** Picks the color behind the frames, so it is there with them only. */
  private readonly backgroundCard: HTMLElement;
  private background = "";
  private state: SpriteSheetState | undefined = undefined;
  private picked: Picture = "camera";
  /** Follows the settings until one is picked. */
  private pickedPlayback: SpriteSheetPlayback | undefined = undefined;
  /** What the switch offers and marks, as it was last made. */
  private shownPictures = "";

  constructor(
    palette: PaletteAccess,
    private readonly cameraView: BakeCameraView,
  ) {
    const picker = new ColorPicker({
      value: DEFAULT_BACKGROUND,
      alpha: false,
      onChange: (color): void => this.setBackground(color),
      live: (color): void => this.setBackground(color),
      palette,
    });
    this.backgroundCard = overlayField(
      "spriteSheet.background",
      "spriteSheet.backgroundTip",
      picker.element,
    );
    this.element = createElement("div", { className: "baker__view" }, [
      cameraView.element,
      this.stage,
      this.message,
      this.picturesCard,
      this.backgroundCard,
      this.facts.element,
    ]);
    this.setBackground(DEFAULT_BACKGROUND);
  }

  /** Shows the picture picked of `state`, and what it waits for. Nothing plays while the screen is
   *  shut. */
  public show(state: SpriteSheetState | undefined): void {
    this.state = state;
    const pictures = picturesOf(state);
    const picture = shownPicture(pictures, this.picked);
    this.showPictures(pictures, picture);
    const sheet = picture === "camera" ? undefined : state?.baked;
    if (picture !== "camera") {
      this.player.setPart(picture);
    }
    this.showPlayback(sheet);
    this.player.show(sheet);
    this.facts.show(sheet);
    this.backgroundCard.hidden = sheet === undefined;
    this.cameraView.show(sheet === undefined ? state : undefined);
    this.paintBackground();
    if (state === undefined) {
      return;
    }
    const message = messageOf(state, picture);
    this.message.hidden = message === undefined;
    this.message.textContent = message === undefined ? "" : t(message);
    this.message.classList.toggle("baker__note--warning", state.failure !== undefined);
  }

  /** Turns from the camera to the baked sheet. */
  public showSheet(): void {
    if (this.picked === "camera") {
      this.pick("color");
    }
  }

  public showCamera(): void {
    this.pick("camera");
  }

  private pick(picture: Picture): void {
    this.picked = picture;
    this.show(this.state);
  }

  private pickPlayback(playback: SpriteSheetPlayback): void {
    this.pickedPlayback = playback;
    this.player.setPlayback(playback);
  }

  /** A sheet of one frame has nothing between frames to pick. */
  private showPlayback(sheet: SpriteSheetOutput | undefined): void {
    this.playback.element.hidden = sheet?.playedMotion === undefined;
    if (sheet !== undefined) {
      const playback = this.pickedPlayback ?? (sheet.settings.motion ? "motion" : "crossFade");
      this.playback.setValue(playback);
      this.player.setPlayback(playback);
    }
  }

  private showPictures(pictures: readonly Picture[], picture: Picture): void {
    const shown = [...pictures, picture].join();
    this.picturesCard.hidden = pictures.length < 2;
    if (shown === this.shownPictures) {
      return;
    }
    this.shownPictures = shown;
    this.pictures.replaceChildren(
      createSegmentedControl<Picture>(
        pictures.map((key) => ({ key, label: t(PICTURE_KEYS[key]) })),
        picture,
        (next) => this.pick(next),
      ).element,
    );
  }

  private setBackground(color: Rgba): void {
    const [red, green, blue] = linearToSrgbRgba(color);
    this.background = cssRgba([red, green, blue]);
    this.player.setBackground([red, green, blue]);
    this.paintBackground();
  }

  private paintBackground(): void {
    this.element.style.background = this.backgroundCard.hidden ? "" : this.background;
  }
}

/** The camera, and the images of the sheet that `state` has. */
function picturesOf(state: SpriteSheetState | undefined): readonly Picture[] {
  const sheet = state?.baked;
  return [
    "camera",
    ...(sheet?.color === undefined ? [] : (["color"] as const)),
    ...(sheet?.normals === undefined ? [] : (["normals"] as const)),
  ];
}

/** `picked`, or the other image of a sheet that has not got it. */
function shownPicture(pictures: readonly Picture[], picked: Picture): Picture {
  return pictures.includes(picked) ? picked : (pictures[1] ?? "camera");
}

function messageOf(
  { job, failure, isStale }: SpriteSheetState,
  picture: Picture,
): TKey | undefined {
  if (job !== undefined) {
    return job.kind === "fit" ? "spriteSheet.fitting" : "spriteSheet.baking";
  }
  if (failure !== undefined) {
    return FAILURE_KEYS[failure];
  }
  if (picture === "camera") {
    return "spriteSheet.cameraHint";
  }
  return isStale ? "spriteSheet.stale" : undefined;
}
