/**
 * Add rows at the foot of a behavior sink's card: Spawn's declares an attribute (name and type),
 * appearing as an `attr:<name>` input on both sinks; Update's declares a signal (name), appearing as
 * a `signal:<name>` input on Update.
 */

import type { AttributeTypeName } from "../../domain/graphModel";
import { ATTRIBUTE_TYPES } from "../../domain/nodePalette";
import { t } from "../../i18n";
import { Dropdown } from "../components/dropdown";
import { attachTooltip } from "../components/tooltip";
import { createElement } from "../dom";
import { glyphIcons, icon } from "../icons";

function typeSelect(
  value: AttributeTypeName,
  onChange: (type: AttributeTypeName) => void,
  scale?: () => number,
): HTMLElement {
  const dropdown = new Dropdown({
    options: ATTRIBUTE_TYPES.map((type) => ({ value: type, label: type })),
    value,
    onChange: (next): void => onChange(next as AttributeTypeName),
    scale,
  });
  return dropdown.element;
}

/** What an add row declares: its name field's placeholder, its button's tooltip, and what adding a
 *  name does (`false` when the name is invalid or taken). */
interface AddRowOptions {
  readonly placeholder: string;
  readonly title: string;
  readonly tip: string;
  readonly onAdd: (name: string) => boolean;
  /** A control between the name field and the button. */
  readonly extra?: HTMLElement;
}

function addRow(options: AddRowOptions): HTMLElement {
  const input = document.createElement("input");
  input.type = "text";
  input.className = "param__input attr__new-name";
  input.placeholder = options.placeholder;

  const add = createElement("button", { className: "attr__add" }, [icon(glyphIcons.plus)]);
  attachTooltip(add, options.title, options.tip);
  const commit = (): void => {
    if (options.onAdd(input.value)) {
      input.value = "";
      input.classList.remove("attr__new-name--invalid");
    } else {
      input.classList.add("attr__new-name--invalid");
    }
  };
  add.addEventListener("click", commit);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      commit();
    }
  });
  input.addEventListener("input", () => input.classList.remove("attr__new-name--invalid"));

  return createElement("div", { className: "attr__row" }, [
    input,
    ...(options.extra === undefined ? [] : [options.extra]),
    add,
  ]);
}

function section(row: HTMLElement): HTMLElement {
  const element = createElement("div", { className: "node__attributes" }, [row]);
  /* Do not start a node drag or selection. */
  element.addEventListener("pointerdown", (event) => event.stopPropagation());
  return element;
}

/** Spawn's add row. `onAdd` returns `false` when the name is invalid or a duplicate. */
export function buildSinkAttributes(
  onAdd: (name: string, type: AttributeTypeName) => boolean,
  scale?: () => number,
): HTMLElement {
  let type: AttributeTypeName = "float";
  return section(
    addRow({
      placeholder: t("graph.attributePlaceholder"),
      title: t("graph.addAttribute"),
      tip: t("graph.addAttributeTip"),
      onAdd: (name) => onAdd(name, type),
      extra: typeSelect(type, (next) => (type = next), scale),
    }),
  );
}

/** Update's add row. `onAdd` returns `false` when the name is invalid or a duplicate. */
export function buildSinkSignals(onAdd: (name: string) => boolean): HTMLElement {
  return section(
    addRow({
      placeholder: t("graph.signalPlaceholder"),
      title: t("graph.addSignal"),
      tip: t("graph.addSignalTip"),
      onAdd,
    }),
  );
}
