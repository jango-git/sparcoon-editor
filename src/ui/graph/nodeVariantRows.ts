import type { GraphNode } from "../../domain/graphModel";
import {
  coerceGeometryVariants,
  DEFAULT_VARIANT_WEIGHT,
  type GeometryVariant,
} from "../../domain/nodePalette";
import { t } from "../../i18n";
import { AssetPicker, type AssetPickerOption } from "../components/assetPicker";
import { NumberControl } from "../components/numberControl";
import { attachTooltip } from "../components/tooltip";
import { createElement } from "../dom";
import { actionIcons, glyphIcons, icon } from "../icons";
import { COL_CENTER, COL_END, COL_IN_DOT, COL_OUT_LABEL, type NodeRow } from "./nodeGrid";
import type { NodeWidgets } from "./nodeWidgets";

/**
 * The surface sink's variants: one row per variant, its mesh picker over the library's mesh assets,
 * its weight and a remove button, then a row adding a variant. Every change commits the whole list
 * into parameter `key`. A weight scrub previews through `onLiveParamChange`. With no mesh in the
 * library it shows a hint pointing at the Assets library.
 */
export function buildVariantRows(
  node: GraphNode,
  key: string,
  options: readonly AssetPickerOption[],
  dependencies: {
    readonly widgets: NodeWidgets;
    readonly onParamChange?: ((key: string, value: unknown) => void) | undefined;
    readonly onLiveParamChange?: ((key: string, value: unknown) => void) | undefined;
    readonly labelledRow: (label: HTMLElement, control: HTMLElement) => NodeRow;
    readonly scale?: (() => number) | undefined;
  },
): NodeRow[] {
  if (options.length === 0) {
    const label = createElement("span", {
      className: "param__label",
      textContent: t("graph.mesh"),
    });
    const placeholder = createElement("span", {
      className: "param__placeholder",
      textContent: t("graph.uploadMeshHint"),
    });
    return [dependencies.labelledRow(label, placeholder)];
  }

  let variants = coerceGeometryVariants(node.parameters[key]);
  const commit = (next: readonly GeometryVariant[]): void => {
    variants = [...next];
    dependencies.onParamChange?.(key, next);
  };
  const withVariant = (index: number, change: Partial<GeometryVariant>): GeometryVariant[] =>
    variants.map((variant, at) => (at === index ? { ...variant, ...change } : variant));

  const pickers: AssetPicker[] = [];
  const weights: NumberControl[] = [];
  const rows = variants.map((variant, index): NodeRow => {
    const picker = new AssetPicker({
      options,
      value: variant.mesh,
      placeholder: "-",
      onChange: (name): void => commit(withVariant(index, { mesh: name })),
      scale: dependencies.scale,
    });
    dependencies.widgets.track(picker);
    pickers.push(picker);

    const live = dependencies.onLiveParamChange;
    const weight = new NumberControl({
      value: variant.weight,
      min: 0,
      step: 0.1,
      onChange: (next): void => commit(withVariant(index, { weight: next })),
      live:
        live === undefined
          ? undefined
          : (next): void => live(key, withVariant(index, { weight: next })),
    });
    dependencies.widgets.track(weight);
    weights.push(weight);
    attachTooltip(weight.element, t("graph.variantWeight"), t("graph.variantWeightTip"));

    const remove = createElement("button", { className: "attr__remove" });
    remove.innerHTML = actionIcons.trash;
    attachTooltip(remove, t("graph.removeVariantTitle"), t("graph.removeVariantTip"));
    remove.addEventListener("click", () => {
      commit(variants.filter((_, at) => at !== index));
    });

    return {
      cells: [
        { element: swallowPointer(picker.element), col: COL_IN_DOT, colEnd: COL_CENTER },
        { element: swallowPointer(weight.element), col: COL_CENTER },
        { element: swallowPointer(remove), col: COL_OUT_LABEL, colEnd: COL_END },
      ],
    };
  });

  dependencies.widgets.registerSyncer(key, (value) => {
    variants = coerceGeometryVariants(value);
    variants.forEach((variant, index) => {
      pickers[index]?.setValue(variant.mesh);
      weights[index]?.setValue(variant.weight);
    });
  });

  const add = createElement("button", { className: "attr__add" }, [icon(glyphIcons.plus)]);
  attachTooltip(add, t("graph.addVariant"), t("graph.addVariantTip"));
  add.addEventListener("click", () => {
    commit([...variants, { mesh: "", weight: DEFAULT_VARIANT_WEIGHT }]);
  });
  rows.push({ cells: [{ element: swallowPointer(add), col: COL_OUT_LABEL, colEnd: COL_END }] });
  return rows;
}

/** `element`, which no longer starts a node drag or selection. */
function swallowPointer(element: HTMLElement): HTMLElement {
  element.addEventListener("pointerdown", (event) => event.stopPropagation());
  return element;
}
