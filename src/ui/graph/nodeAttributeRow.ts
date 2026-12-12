import type { GraphNode } from "../../domain/graphModel";
import type { AttributeTypeName } from "../../domain/graphModel";
import { ATTRIBUTE_TYPES } from "../../domain/nodePalette";
import { t } from "../../i18n";
import { attachCountdownConfirm } from "../components/countdownConfirm";
import { Dropdown } from "../components/dropdown";
import { attachTooltip } from "../components/tooltip";
import { createElement } from "../dom";
import { actionIcons } from "../icons";
import type { NodeRow } from "./nodeGrid";
import type { NodeWidgets } from "./nodeWidgets";

/** Presses to confirm removing a declared attribute (see {@link attachCountdownConfirm}). */
const REMOVE_CLICKS = 4;

/** A selectable attribute for an attribute node's dropdown (name + element type). */
export interface AttributeOption {
  readonly name: string;
  readonly type: string;
  /** What tells it apart in the dropdown, when its name alone does not. default `name` */
  readonly value?: string;
  /** What the dropdown shows. default `name` */
  readonly label?: string;
}

/** Wiring for an attribute node (`custom-attribute`, `inherited-attribute`): the attributes it
 *  can read + a picker. */
export interface AttributeNodeConfig {
  readonly options: readonly AttributeOption[];
  /** The option the node reads now. default the one named by its `name` param */
  readonly current?: string;
  /** What the picker shows with no option to offer. default "declare one..." */
  readonly emptyText?: string;
  /** Chooses which attribute the node reads (a structural edit - replaces the node). */
  readonly onSelect: (option: AttributeOption) => void;
}

/**
 * The names a sink declares as its own input rows (attributes on Spawn, signals on Update), and the
 * controls each such row carries: a rename field in place of its label, an element-type picker when
 * the name has a type, and a remove button.
 */
export interface DeclaredSlotEditor {
  /** The declared name a sink input `slot` stands for, or `undefined` for another slot. */
  readonly nameOf: (slot: string) => string | undefined;
  readonly onRename: (oldName: string, newName: string) => boolean;
  readonly onRemove: (name: string) => void;
  readonly onSetType?: ((name: string, type: AttributeTypeName) => void) | undefined;
  /** The remove button's tooltip title, and its text for a name. */
  readonly removeTitle: string;
  readonly removeTip: (name: string) => string;
}

/**
 * The trash button that removes a declared name, sitting at the end of its input row. Guarded by
 * the shared countdown-confirm control so a stray click never drops one.
 */
export function buildDeclaredSlotRemove(name: string, editor: DeclaredSlotEditor): HTMLElement {
  const onRemove = editor.onRemove;
  const remove = createElement("button", { className: "attr__remove confirm-danger" });
  remove.innerHTML = actionIcons.trash;
  attachTooltip(remove, editor.removeTitle, editor.removeTip(name));
  remove.addEventListener("pointerdown", (event) => event.stopPropagation());
  attachCountdownConfirm(remove, actionIcons.trash, REMOVE_CLICKS, () => onRemove(name));
  return remove;
}

/**
 * The free-text Name field on a declared name's own input row (replaces the plain socket label
 * there) - renaming retargets the slot and everything reading the name, so it commits on
 * blur/Enter rather than per keystroke. An invalid/duplicate name is flagged and left
 * for the user to fix rather than silently reverted, matching the "add attribute" row below.
 */
export function buildDeclaredSlotName(
  name: string,
  onRename: (oldName: string, newName: string) => boolean,
): HTMLElement {
  const input = document.createElement("input");
  input.type = "text";
  input.className = "param__input attr__name";
  input.value = name;
  input.addEventListener("pointerdown", (event) => event.stopPropagation());
  input.addEventListener("input", () => input.classList.remove("attr__name--invalid"));
  input.addEventListener("change", () => {
    if (onRename(name, input.value)) {
      input.classList.remove("attr__name--invalid");
    } else {
      input.classList.add("attr__name--invalid");
    }
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      input.blur();
    }
  });
  return input;
}

/**
 * The element-type dropdown on a declared attribute's row. Changing it retypes the attribute
 * in place (a structural edit that recompiles) - the counterpart of the add row's type picker.
 */
export function buildAttributeType(
  name: string,
  currentType: string,
  onSetType: (name: string, type: AttributeTypeName) => void,
  scale?: () => number,
): HTMLElement {
  const dropdown = new Dropdown({
    options: ATTRIBUTE_TYPES.map((type) => ({ value: type, label: type })),
    value: currentType,
    onChange: (next): void => onSetType(name, next as AttributeTypeName),
    scale,
  });
  dropdown.element.addEventListener("pointerdown", (event) => event.stopPropagation());
  return dropdown.element;
}

/** The attribute picker for a `custom-attribute` node: a dropdown of the declared attributes. */
export function buildAttributeRow(
  node: GraphNode,
  config: AttributeNodeConfig,
  widgets: NodeWidgets,
  labelledRow: (label: HTMLElement, control: HTMLElement) => NodeRow,
  scale?: () => number,
): NodeRow {
  const label = createElement("span", {
    className: "param__label",
    textContent: t("graph.attribute"),
  });
  const current = config.current ?? String(node.parameters["name"] ?? "");
  const valueOf = (option: AttributeOption): string => option.value ?? option.name;

  let control: HTMLElement;
  if (config.options.length === 0) {
    control = createElement("span", {
      className: "param__placeholder",
      textContent: config.emptyText ?? t("graph.declareAttribute"),
    });
  } else {
    const dropdown = new Dropdown({
      options: config.options.map((option) => ({
        value: valueOf(option),
        label: option.label ?? option.name,
      })),
      value: current,
      placeholder: "-",
      onChange: (value): void => {
        const chosen = config.options.find((option) => valueOf(option) === value);
        if (chosen !== undefined) {
          config.onSelect(chosen);
        }
      },
      scale,
    });
    widgets.track(dropdown);
    control = dropdown.element;
  }

  return labelledRow(label, control);
}
