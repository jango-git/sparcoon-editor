import {
  FX_VERTEX_ATTRIBUTES_PARAM,
  type FXVertexAttribute,
} from "../../engine/core/nodes/vertexAttributes";
import { t } from "../../i18n";
import { Dropdown } from "../components/dropdown";
import { attachTooltip } from "../components/tooltip";
import { createElement } from "../dom";
import { type Cell, centerCell, COL_CENTER, type NodeRow } from "./nodeGrid";
import type { NodeWidgets } from "./nodeWidgets";
import { createRemoveButton } from "./removeButton";

/** The vertex attributes a node gives of the mesh it picks, and those it may add. */
export interface VertexAttributeConfig {
  readonly declared: readonly FXVertexAttribute[];
  /** The picked mesh's attributes not declared yet, each of the type the mesh stores it as. */
  readonly offered: readonly FXVertexAttribute[];
}

/**
 * One row per vertex attribute declared on the node, a remove button beside its output, then a
 * dropdown adding one of the picked mesh's, left out when the mesh has no more of them.
 */
export function buildVertexAttributeRows(
  { declared, offered }: VertexAttributeConfig,
  dependencies: {
    readonly widgets: NodeWidgets;
    readonly onParamChange?: ((key: string, value: unknown) => void) | undefined;
    readonly labelledRow: (label: HTMLElement, control: HTMLElement) => NodeRow;
    /** The label and the dot of the output `name`. */
    readonly outputCells: (name: string) => readonly Cell[];
    readonly scale?: (() => number) | undefined;
  },
): NodeRow[] {
  const commit = (next: readonly FXVertexAttribute[]): void =>
    dependencies.onParamChange?.(FX_VERTEX_ATTRIBUTES_PARAM, next);

  const rows = declared.map(({ name }): NodeRow => {
    const remove = createRemoveButton(
      t("graph.removeVertexAttribute"),
      t("graph.removeVertexAttributeTip", { name }),
    );
    remove.addEventListener("click", () =>
      commit(declared.filter((attribute) => attribute.name !== name)),
    );
    return {
      cells: [{ element: centerCell(remove), col: COL_CENTER }, ...dependencies.outputCells(name)],
    };
  });
  if (offered.length === 0) {
    return rows;
  }

  const label = createElement("span", {
    className: "param__label",
    textContent: t("graph.vertexAttribute"),
  });
  attachTooltip(label, t("graph.vertexAttribute"), t("graph.vertexAttributeTip"));
  const add = new Dropdown({
    options: offered.map(({ name, type }) => ({ value: name, label: name, hint: type })),
    value: "",
    placeholder: t("graph.addVertexAttribute"),
    onChange: (name): void =>
      commit([...declared, ...offered.filter((attribute) => attribute.name === name)]),
    scale: dependencies.scale,
  });
  dependencies.widgets.track(add);
  return [...rows, dependencies.labelledRow(label, add.element)];
}
