/** The card over a baked sheet with what a bake finds out and its images do not say. */

import { t, type TKey } from "../i18n";
import type { SpriteSheetOutput } from "../model/spriteSheetOutput";
import { cssRgba, type Rgb, rgbToHex } from "../util/color";
import { withTip } from "./bakerLayout";
import { createElement } from "./dom";
import { SETTINGS_ROW } from "./panels/settingsRows";
import { field } from "./primitives/field";

export class SpriteSheetFacts {
  public readonly element = createElement("div", {
    className: "viewport-card baker__facts preview-settings",
  });

  private shown: SpriteSheetOutput | undefined = undefined;

  public show(baked: SpriteSheetOutput | undefined): void {
    this.element.hidden = baked === undefined;
    if (baked !== undefined && baked !== this.shown) {
      this.element.replaceChildren(...factRows(baked));
    }
    this.shown = baked;
  }
}

function factRows({
  color,
  motion,
  averageColor,
  additivity,
  planeSize,
  offset,
}: SpriteSheetOutput): HTMLElement[] {
  return [
    ...(planeSize === undefined
      ? []
      : [factRow("spriteSheet.factPlane", "spriteSheet.factPlaneTip", planeSize, " x ")]),
    ...(offset === undefined
      ? []
      : [factRow("spriteSheet.factOffset", "spriteSheet.factOffsetTip", offset)]),
    factRow("spriteSheet.factAdditivity", "spriteSheet.factAdditivityTip", [additivity]),
    ...(motion === undefined
      ? []
      : [factRow("spriteSheet.factMotion", "spriteSheet.factMotionTip", [motion.strength])]),
    ...(color === undefined ? [colorRow(averageColor)] : []),
  ];
}

function factRow(label: TKey, tip: TKey, values: readonly number[], separator = ", "): HTMLElement {
  const rounded = values.map((each) => String(Math.round(each * 1000) / 1000));
  return textRow(label, tip, [rounded.join(separator)]);
}

function colorRow(color: Rgb): HTMLElement {
  const swatch = createElement("span", { className: "baker__swatch" });
  swatch.style.background = cssRgba(color);
  return textRow("spriteSheet.factColor", "spriteSheet.factColorTip", [swatch, rgbToHex(color)]);
}

function textRow(label: TKey, tip: TKey, content: readonly (Node | string)[]): HTMLElement {
  const value = createElement("span", { className: "baker__value" });
  value.append(...content);
  return withTip(field(t(label), value, SETTINGS_ROW), label, tip);
}
