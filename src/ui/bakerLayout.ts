/**
 * What the bakers of the Content sheet share. A baker is a screen in place of the sheet's blocks:
 * a view of the result on the left, a settings form on the right with its actions always in sight
 * under it, and a button back.
 */

import { t, type TKey } from "../i18n";
import { attachTooltip } from "./components/tooltip";
import { createElement } from "./dom";
import { glyphIcons } from "./icons";
import { outlineButton, setOutlineLabel } from "./outlineButton";
import { field } from "./primitives/field";

export function bakerButton(glyph: string, label: TKey, tip: TKey): HTMLButtonElement {
  return outlineButton(glyph, t(label), t(tip), "content-export__button");
}

/** `row` with the tooltip of what it sets. */
export function withTip(row: HTMLElement, title: TKey, tip: TKey): HTMLElement {
  attachTooltip(row, t(title), t(tip));
  return row;
}

/** The button back to the sheet's blocks, in the corner their close button has. */
export function bakerBackButton(tip: TKey, onBack: () => void): HTMLButtonElement {
  const back = outlineButton(glyphIcons.chevronLeft, t("baker.back"), t(tip), "baker__back");
  back.addEventListener("click", onBack);
  return back;
}

/** A card with a control of the view, in one of its top corners. */
export function overlayCard(content: HTMLElement, side: "left" | "right"): HTMLElement {
  return createElement(
    "div",
    { className: `viewport-card baker__overlay baker__overlay--${side}` },
    [content],
  );
}

/** A labeled setting of the view alone, in its top right corner. */
export function overlayField(label: TKey, tip: TKey, control: HTMLElement): HTMLElement {
  const row = field(t(label), control, {
    rowClassName: "baker__overlay-field",
    labelClassName: "baker__overlay-label",
  });
  return overlayCard(withTip(row, label, tip), "right");
}

export function bakerLayout(parts: {
  readonly title: TKey;
  readonly view: HTMLElement;
  readonly form: readonly HTMLElement[];
  readonly actions: readonly HTMLElement[];
  readonly back: HTMLElement;
}): HTMLElement {
  const settings = createElement("div", { className: "content-export baker__settings" }, [
    createElement("div", {
      className: "content-sheet__title content-export__title",
      textContent: t(parts.title),
    }),
    createElement("div", { className: "content-export__form" }, [...parts.form]),
    createElement("div", { className: "baker__actions" }, [...parts.actions]),
  ]);
  return createElement("div", { className: "baker" }, [parts.view, settings, parts.back]);
}

export interface RunButton {
  readonly element: HTMLButtonElement;
  /** Tells how far the job under way has got, `0..1`, or that there is none. */
  show(progress: number | undefined): void;
}

/** The button that starts a long job, and stops it while it runs. */
export function runButton(
  glyph: string,
  label: TKey,
  tip: TKey,
  { start, stop }: { readonly start: () => void; readonly stop: () => void },
): RunButton {
  const element = bakerButton(glyph, label, tip);
  let isRunning = false;
  element.addEventListener("click", () => (isRunning ? stop() : start()));
  return {
    element,
    show: (progress): void => {
      isRunning = progress !== undefined;
      setOutlineLabel(
        element,
        progress === undefined
          ? t(label)
          : t("baker.cancel", { percent: String(Math.floor(progress * 100)) }),
      );
    },
  };
}
