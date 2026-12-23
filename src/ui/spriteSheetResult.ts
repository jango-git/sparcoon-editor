/** What the sprite sheet screen says about a bake under the settings: its warnings and downloads. */

import { hasNextFrames, type SpriteSheetSettings } from "../domain/spriteSheet";
import { t, type TKey } from "../i18n";
import type { SpriteSheetOutput, SpriteSheetOutputWarning } from "../model/spriteSheetOutput";
import type { SpriteSheetState } from "../model/spriteSheetSession";
import { encodeRgbaPng, type RgbaImage } from "../util/png";
import { bakerButton, withTip } from "./bakerLayout";
import { createElement } from "./dom";
import { downloadFile, projectFileName } from "./download";
import { assetIcons } from "./icons";

/** What each warning is called, and its explanation. */
const WARNING_KEYS: Readonly<Record<SpriteSheetOutputWarning, readonly [TKey, TKey]>> = {
  clipped: ["spriteSheet.warningClipped", "spriteSheet.warningClippedTip"],
  enlarged: ["spriteSheet.warningEnlarged", "spriteSheet.warningEnlargedTip"],
  unfinished: ["spriteSheet.warningUnfinished", "spriteSheet.warningUnfinishedTip"],
  mixed: ["spriteSheet.warningMixed", "spriteSheet.warningMixedTip"],
  opaque: ["spriteSheet.warningOpaque", "spriteSheet.warningOpaqueTip"],
  unlit: ["spriteSheet.warningUnlit", "spriteSheet.warningUnlitTip"],
  glow: ["spriteSheet.warningGlow", "spriteSheet.warningGlowTip"],
  recolored: ["spriteSheet.warningRecolored", "spriteSheet.warningRecoloredTip"],
  mismatched: ["spriteSheet.warningMismatched", "spriteSheet.warningMismatchedTip"],
};

/** An image of the bake to save. */
interface Download {
  readonly label: TKey;
  readonly tip: TKey;
  readonly extension: string;
  readonly isAskedFor: (settings: SpriteSheetSettings) => boolean;
  readonly imageOf: (baked: SpriteSheetOutput) => RgbaImage | undefined;
}

const DOWNLOADS: readonly Download[] = [
  {
    label: "spriteSheet.color",
    tip: "spriteSheet.downloadColorTip",
    extension: "png",
    isAskedFor: ({ color }) => color,
    imageOf: ({ color }) => color,
  },
  {
    label: "spriteSheet.normals",
    tip: "spriteSheet.downloadNormalsTip",
    extension: "normals.png",
    isAskedFor: ({ normals }) => normals,
    imageOf: ({ normals }) => normals,
  },
  {
    label: "spriteSheet.motion",
    tip: "spriteSheet.downloadMotionTip",
    extension: "motion.png",
    isAskedFor: (settings) => settings.motion && hasNextFrames(settings),
    imageOf: ({ motion }) => motion?.image,
  },
];

export class SpriteSheetResult {
  public readonly warnings = createElement("div", { className: "baker__warnings" });
  public readonly downloads: HTMLElement;

  private readonly buttons = DOWNLOADS.map((download) => ({
    download,
    button: bakerButton(assetIcons.download, download.label, download.tip),
  }));
  private shown: SpriteSheetOutput | undefined = undefined;

  /** @param projectName The name of the project, which the files are named after. */
  constructor(projectName: () => string) {
    for (const { download, button } of this.buttons) {
      button.addEventListener("click", () => {
        const image = this.shown && download.imageOf(this.shown);
        if (image !== undefined) {
          void downloadPng(image, projectFileName(projectName(), download.extension));
        }
      });
    }
    this.downloads = createElement(
      "div",
      { className: "content-export__row" },
      this.buttons.map(({ button }) => button),
    );
  }

  /** Shows the downloads the settings of `state` give, and what there is to say about its bake. */
  public show(state: SpriteSheetState | undefined): void {
    const baked = state?.baked;
    const isReady = baked !== undefined && state?.isStale === false;
    for (const { download, button } of this.buttons) {
      button.hidden = state === undefined || !download.isAskedFor(state.settings);
      button.disabled = !isReady;
    }
    if (baked === this.shown) {
      return;
    }
    this.shown = baked;
    this.warnings.replaceChildren(...warningRows(baked?.warnings ?? []));
  }
}

function warningRows(warnings: readonly SpriteSheetOutputWarning[]): HTMLElement[] {
  /* A clipped effect cannot be shot from closer. */
  const isClipped = warnings.includes("clipped");
  return warnings.map((warning) => {
    const [title, tip] = WARNING_KEYS[warning];
    const row = createElement("div", {
      className: "baker__note baker__note--warning",
      textContent: t(title),
    });
    return withTip(
      row,
      title,
      warning === "enlarged" && isClipped ? "spriteSheet.warningEnlargedClippedTip" : tip,
    );
  });
}

async function downloadPng(image: RgbaImage, fileName: string): Promise<void> {
  downloadFile(fileName, await encodeRgbaPng(image), "image/png");
}
