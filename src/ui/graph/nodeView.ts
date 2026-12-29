/**
 * DOM card for one node: title, socket rows and parameter widgets from `describe().params`.
 * `update` re-syncs widgets from the model and skips a field being edited.
 */

import { assetPicksOf } from "../../domain/assetPicks";
import type { GraphNode } from "../../domain/graphModel";
import type { NodeMetrics } from "../../domain/layout/arrangeGraph";
import type { FXNodeMeta, FXParamMeta, FXSocketMeta } from "../../domain/nodePalette";
import { humanizeKey } from "../../domain/nodePalette";
import type { FXAssetKind } from "../../engine/core/nodes/FXAssetKind";
import { t } from "../../i18n";
import { nodeDescription, nodeLabel, nodeParamLabel, nodeSocketLabel } from "../../i18n/nodeText";
import type { AssetPickerOption } from "../components/assetPicker";
import type { PaletteAccess } from "../components/colorPicker";
import { attachTooltip } from "../components/tooltip";
import { createElement } from "../dom";
import { snappedCardWidth } from "./cardWidth";
import { buildAssetRow } from "./nodeAssetRow";
import {
  type AttributeNodeConfig,
  buildAttributeRow,
  buildAttributeType,
  buildDeclaredSlotName,
  buildDeclaredSlotRemove,
  type DeclaredSlotEditor,
} from "./nodeAttributeRow";
import {
  type Cell,
  centerCell,
  COL_CENTER,
  COL_END,
  COL_IN_DOT,
  COL_IN_LABEL,
  COL_OUT_DOT,
  COL_OUT_LABEL,
  mountBody,
  type NodeRow,
} from "./nodeGrid";
import { buildHelpIcon } from "./nodeHelpIcon";
import { buildTextureAssetRows, type TextureAssetOption } from "./nodeTextureRow";
import { buildVariantRows } from "./nodeVariantRows";
import { buildVertexAttributeRows, type VertexAttributeConfig } from "./nodeVertexAttributeRows";
import { NodeWidgets } from "./nodeWidgets";
import { socketTypeColor } from "./socketColors";

export type { AttributeNodeConfig, AttributeOption } from "./nodeAttributeRow";
export type { TextureAssetOption } from "./nodeTextureRow";

export type ParamChangeHandler = (key: string, value: unknown) => void;

/** Which end of an edge a socket is: an output source (right) or input target (left). */
export type SocketSide = "input" | "output";

/** Identifies one socket on one placed node, with its carried type (for compatibility). */
export interface SocketRef {
  readonly nodeId: string;
  readonly socketKey: string;
  readonly side: SocketSide;
  /** GLSL type name, or `"T"` for a generic socket. */
  readonly type: string;
}

/** Starts a wire drag from a socket dot (the canvas turns it into a connection/binding). */
export type SocketPointerHandler = (event: PointerEvent, socket: SocketRef) => void;

/**
 * Params of an attribute node the editor does not surface: `type` (and an inherited attribute's
 * `source`) is derived from the chosen attribute, and `stage`/`phase` are placement - inferred,
 * not user-set.
 */
const ATTRIBUTE_NODE_HIDDEN_PARAMS: ReadonlySet<string> = new Set([
  "type",
  "stage",
  "phase",
  "source",
]);

/** Shared empty set for the default (no connected inputs) case, to avoid per-view allocation. */
const NO_CONNECTED_INPUTS: ReadonlySet<string> = new Set();

/** The header cost badge while it has no number: a graph that has not compiled, a node that does
 *  not build on its own. */
const NO_COST = "-";

/** The header cost badge's display text - whole numbers, matching the Stats panel's formatting. */
function formatCost(cost: number): string {
  return Math.round(cost).toLocaleString("en-US");
}

/** Grid rows a gradient (color-ramp) block occupies: a label + preview bar + stop editor. */
const GRADIENT_ROW_SPAN = 4;

/**
 * Grid rows a curve block occupies. Taller than a gradient: a label + the ~96px SVG plot + two
 * stacked settings rows (the selected-anchor editor and the value-range fields) + gaps, ~183px.
 * Sized (rows x 24px) to comfortably clear the content so the block never overflows its cell.
 */
const CURVE_ROW_SPAN = 8;

/** What a {@link NodeView} card is built with beyond its node and metadata; an absent field and
 *  `undefined` are the same. */
export interface NodeViewOptions {
  readonly onParamChange?: ParamChangeHandler | undefined;
  /**
   * Fires on every intermediate step of a scrub/drag control (a live preview, no history entry);
   * omitted entirely for a behavior-graph node, whose params then report nothing until release
   * (see graphCanvas.ts's wiring and NodeWidgets' matching `live` channel).
   */
  readonly onLiveParamChange?: ParamChangeHandler | undefined;
  readonly attribute?: AttributeNodeConfig | undefined;
  readonly onSocketPointerDown?: SocketPointerHandler | undefined;
  readonly connectedInputs?: ReadonlySet<string> | undefined;
  readonly textureAssets?: readonly TextureAssetOption[] | undefined;
  /** The names this sink declares on its own input rows, which those rows edit. */
  readonly declaredSlots?: readonly DeclaredSlotEditor[] | undefined;
  /**
   * The header cost badge: a node's own operations (`"node"`), what its graph compiled to under a
   * sink (`"sink"`), or none. Its number comes with {@link NodeView.setCost}.
   */
  readonly costBadge?: "node" | "sink" | undefined;
  /** Forwarded to every color-flagged field's picker/ramp (see NodeWidgets' matching param). */
  readonly paletteAccess?: PaletteAccess | undefined;
  /**
   * Live graph zoom (graphCanvas.ts's `() => this.viewport.scale`), forwarded to every dropdown
   * this card builds so a popup's rows visually match the zoomed trigger they hang from.
   */
  readonly scale?: (() => number) | undefined;
  /** The library's assets of each kind a node's asset parameter picks from (none otherwise). */
  readonly assetOptions?: Readonly<Partial<Record<FXAssetKind, readonly AssetPickerOption[]>>>;
  /** The vertex attributes of a node that samples a mesh, whose rows hold their outputs. */
  readonly vertexAttributes?: VertexAttributeConfig | undefined;
}

export class NodeView {
  public readonly element: HTMLElement;
  /** Socket dot elements, keyed `${side}:${key}`, for wire endpoint measurement. */
  private readonly socketDots = new Map<string, HTMLElement>();
  /** Builds, syncs and disposes the card's value controls (params + editable input sockets). */
  private readonly widgets: NodeWidgets;
  /** The header cost badge's value box, present when the node has a {@link NodeViewOptions.costBadge}. */
  private readonly costValue: HTMLElement | undefined;
  /** The node's stable type - the i18n lookup key for its label/description/socket/param text
   *  (see `i18n/nodeText.ts`), never displayed itself. */
  private readonly nodeType: string;

  private readonly onParamChange: ParamChangeHandler | undefined;

  constructor(node: GraphNode, metadata: FXNodeMeta | undefined, options: NodeViewOptions = {}) {
    const {
      onLiveParamChange,
      attribute,
      onSocketPointerDown,
      connectedInputs = NO_CONNECTED_INPUTS,
      textureAssets = [],
      declaredSlots = [],
      costBadge,
      paletteAccess,
      scale,
      assetOptions = {},
      vertexAttributes,
    } = options;
    this.onParamChange = options.onParamChange;
    this.nodeType = node.type;
    this.widgets = new NodeWidgets(
      metadata,
      this.onParamChange,
      onLiveParamChange,
      paletteAccess,
      scale,
    );
    const allParameters = metadata === undefined ? [] : Object.entries(metadata.params);
    // A free-text parameter name (a named uniform/binding slot), rendered as a body text field.
    const paramNameKey = metadata?.customParams?.find(
      (customParam) => customParam.kind === "param-name",
    )?.key;
    // An attribute node (`custom-attribute`(-components)) is driven by an attribute picker;
    // its type and placement are derived, so those params are hidden.
    const isAttributeNode =
      metadata?.customParams?.some(
        (customParam) =>
          customParam.kind === "attribute-name" || customParam.kind === "inherit-source",
      ) ?? false;
    // `constant` is a pure inline-literal source - it never takes an input wire, so its
    // socket dots are hidden (only the editable value fields show; the connect affordance
    // would be noise). Its value still renders as an editable row below.
    const hideInputSockets = metadata?.type === "constant";
    const paramEntries = allParameters.filter(
      ([key]) => !(isAttributeNode && ATTRIBUTE_NODE_HIDDEN_PARAMS.has(key)),
    );
    const allInputs = metadata?.inputs ?? [];

    const label = nodeLabel(this.nodeType) ?? node.type;
    const titleChildren: HTMLElement[] = [
      createElement("span", { className: "node__title-text", textContent: label }),
    ];
    if (costBadge !== undefined) {
      this.costValue = createElement("span", { className: "node__cost", textContent: NO_COST });
      if (costBadge === "node") {
        attachTooltip(this.costValue, t("stats.cost"), t("stats.costTip"));
      } else {
        attachTooltip(this.costValue, t("stats.graphCost"), t("stats.graphCostTip"));
      }
      titleChildren.push(this.costValue);
    }
    // tooltip. Skipped when the node has no description.
    const description = nodeDescription(this.nodeType, { domain: metadata?.domain })?.trim() ?? "";
    if (description !== "") {
      titleChildren.push(buildHelpIcon(label, description));
    }
    const title = createElement("div", { className: "node__title" }, titleChildren);

    const bodyRows: NodeRow[] = [];

    // Socket rows: each input on the left (dot / name / inline default) is paired by row
    // index with an output on the right, yielding a combined
    // `[in][name][default] ... [out name][out]` row wherever both exist. `constant` hides its
    // input dots, leaving just the full-width value editor. An unconnected input shows its
    // value editor inline; it collapses once a wire lands (the canvas rebuilds this view).
    const outputs = new Map(
      (metadata?.outputs ?? []).map((socket): [string, Cell[]] => [
        socket.key,
        [
          { element: this.buildLabel(socket, "output"), col: COL_OUT_LABEL },
          {
            element: this.buildDot(node.id, socket, "output", onSocketPointerDown),
            col: COL_OUT_DOT,
          },
        ],
      ]),
    );
    const attributeOutputs = new Set(vertexAttributes?.declared.map(({ name }) => name));
    const outputCells = [...outputs].flatMap(([key, cells]) =>
      attributeOutputs.has(key) ? [] : [cells],
    );
    const inputRows = allInputs.map((socket): Cell[] => {
      const cells: Cell[] = [];
      // A declared name (Spawn's attributes, Update's signals) lives on its own input row, never
      // mirrored in a separate list below: a rename field in place of the plain label, a type
      // picker for an attribute, and a remove button in the (unused, sinks have no outputs) right lane. A row its
      // sink uses but does not declare (an attribute on Update) stays a plain, wireable input.
      const declared = declaredSlots
        .map((editor) => ({ editor, name: editor.nameOf(socket.key) }))
        .find((candidate) => candidate.name !== undefined);
      if (!hideInputSockets) {
        cells.push({
          element: this.buildDot(node.id, socket, "input", onSocketPointerDown),
          col: COL_IN_DOT,
        });
        cells.push({
          element:
            declared?.name !== undefined
              ? buildDeclaredSlotName(declared.name, declared.editor.onRename)
              : this.buildLabel(socket, "input"),
          col: COL_IN_LABEL,
        });
      }
      if (socket.control !== undefined && !connectedInputs.has(socket.key)) {
        const control = centerCell(this.widgets.createSocketControl(node, socket));
        // With a dot shown the editor sits in the centre lane; a dot-less `constant` editor
        // stretches across the input+centre lanes. Either way it stops before the output
        // lanes so it never overlaps a paired output on the same row.
        cells.push(
          hideInputSockets
            ? { element: control, col: COL_IN_DOT, colEnd: COL_OUT_LABEL }
            : { element: control, col: COL_CENTER },
        );
      }
      if (declared?.name !== undefined) {
        const { editor, name } = declared;
        if (editor.onSetType !== undefined) {
          const typePicker = buildAttributeType(name, socket.type, editor.onSetType, scale);
          cells.push({ element: typePicker, col: COL_CENTER });
        }
        const remove = buildDeclaredSlotRemove(name, editor);
        cells.push({ element: remove, col: COL_OUT_LABEL, colEnd: COL_END });
      }
      return cells;
    });
    const socketRowCount = Math.max(inputRows.length, outputCells.length);
    for (let index = 0; index < socketRowCount; index += 1) {
      bodyRows.push({ cells: [...(inputRows[index] ?? []), ...(outputCells[index] ?? [])] });
    }

    // Body params below the sockets: the parameter name field, the attribute picker, then the
    // ordinary parameter widgets - each `[label][control]`, aligned to the same columns.
    if (paramNameKey !== undefined) {
      // A Texture picks a raster asset from the library (a dropdown of uploaded
      // textures); a Timeline Value keeps a free-text name for its uniform/binding slot.
      if (metadata?.type === "texture") {
        bodyRows.push(
          ...buildTextureAssetRows(node, paramNameKey, textureAssets, {
            widgets: this.widgets,
            onParamChange: this.onParamChange,
            labelledRow: (label, control) => this.labelledRow(label, control),
            scale,
          }),
        );
      } else {
        bodyRows.push(this.paramNameRow(node, paramNameKey));
      }
    }
    const picks = assetPicksOf(metadata);
    for (const pick of picks.filter((each) => !each.list)) {
      bodyRows.push(
        buildAssetRow(node, pick.key, pick.kind, assetOptions[pick.kind] ?? [], {
          widgets: this.widgets,
          onParamChange: this.onParamChange,
          labelledRow: (label, control) => this.labelledRow(label, control),
          scale,
        }),
      );
    }
    if (vertexAttributes !== undefined) {
      bodyRows.push(
        ...buildVertexAttributeRows(vertexAttributes, {
          widgets: this.widgets,
          onParamChange: this.onParamChange,
          labelledRow: (label, control) => this.labelledRow(label, control),
          outputCells: (name) => outputs.get(name) ?? [],
          scale,
        }),
      );
    }
    if (isAttributeNode && attribute !== undefined) {
      bodyRows.push(
        buildAttributeRow(
          node,
          attribute,
          this.widgets,
          (label, control) => this.labelledRow(label, control),
          scale,
        ),
      );
    }
    for (const [key, parameter] of paramEntries) {
      bodyRows.push(this.paramRow(node, key, parameter));
    }
    for (const pick of picks.filter((each) => each.list)) {
      bodyRows.push(
        ...buildVariantRows(node, pick.key, assetOptions[pick.kind] ?? [], {
          widgets: this.widgets,
          onParamChange: this.onParamChange,
          onLiveParamChange,
          labelledRow: (label, control) => this.labelledRow(label, control),
          scale,
        }),
      );
    }

    const body = mountBody(bodyRows);
    this.element = createElement("div", { className: "node" }, [title, body]);

    // Height falls out of the flex column: the title cell plus the grid's rows, each a whole
    // grid cell tall, so the box stays grid-aligned. Width is content-sized in
    // {@link finalizeSize} once the card is in the DOM and can be measured.
    this.update(node, false);
  }

  /**
   * Sizes the card to its content in whole grid cells (`cardWidth.ts`). Must run after the element
   * is in the DOM; the canvas calls it right after mounting the node. Text in a fallback font can
   * be wider than the web font's, so it re-sizes once fonts are ready - guarded for environments
   * (tests) without the Font Loading API.
   */
  public finalizeSize(): void {
    this.snapWidth();
    const fonts = document.fonts as FontFaceSet | undefined;
    if (fonts !== undefined) {
      fonts.ready.then(() => this.snapWidth()).catch(() => {});
    }
  }

  public dispose(): void {
    this.widgets.dispose();
  }

  /**
   * Re-syncs the card from the model.
   */
  public update(node: GraphNode, selected: boolean): void {
    this.setPosition(node.position.x, node.position.y);
    this.element.classList.toggle("node--selected", selected);
    this.widgets.sync(node);
  }

  /** Shows `cost` in the header badge, or a dash while there is none to show. */
  public setCost(cost: number | undefined): void {
    if (this.costValue !== undefined) {
      this.costValue.textContent = cost === undefined ? NO_COST : formatCost(cost);
    }
  }

  public setPosition(x: number, y: number): void {
    this.element.style.transform = `translate(${x}px, ${y}px)`;
  }

  /** The socket dot element for one port, used by the canvas to place a wire's endpoint. */
  public socketDot(side: SocketSide, key: string): HTMLElement | undefined {
    return this.socketDots.get(`${side}:${key}`);
  }

  /**
   * The card's size and each socket dot's centre height from its top, in graph units - what the
   * auto-layout (`domain/layout/arrangeGraph.ts`) places it by. Measured live, so it reflects the
   * card as drawn (collapsed value editors, font-snapped width).
   */
  public layoutMetrics(): NodeMetrics {
    const card = this.element.getBoundingClientRect();
    const height = this.element.offsetHeight;
    const scale = height > 0 ? card.height / height : 1;
    const inputRows: Record<string, number> = {};
    const outputRows: Record<string, number> = {};
    for (const [entry, dot] of this.socketDots) {
      const separator = entry.indexOf(":");
      const rows = entry.slice(0, separator) === "input" ? inputRows : outputRows;
      const box = dot.getBoundingClientRect();
      rows[entry.slice(separator + 1)] = (box.top + box.height / 2 - card.top) / scale;
    }
    return { width: this.element.offsetWidth, height, inputRows, outputRows };
  }

  /**
   * Paints each socket dot filled (accent) when it carries an edge. `filledKeys` holds the
   * connected ports as `${side}:${socketKey}`; the canvas recomputes it from the graph's
   * connections and bindings on every render.
   */
  public applySocketFills(filledKeys: ReadonlySet<string>): void {
    for (const [key, dot] of this.socketDots) {
      dot.classList.toggle("socket__dot--filled", filledKeys.has(key));
    }
  }

  /**
   * Pins the card to its grid width. A card that cannot be measured yet (a hidden panel, or
   * detached) keeps its width, the CSS `max-content` before the first pin; a later call pins it.
   */
  private snapWidth(): void {
    const width = snappedCardWidth(this.element);
    if (width !== undefined) {
      this.element.style.width = `${width}px`;
    }
  }

  /**
   * A socket's connection dot - its own grid cell and the wire's drag handle: pressing it
   * starts a wire (stopping the node-drag gesture), and it carries the socket's identity as
   * data attributes so the canvas can hit-test a drop with `elementFromPoint`.
   */
  private buildDot(
    nodeId: string,
    socket: FXSocketMeta,
    side: SocketSide,
    onSocketPointerDown?: SocketPointerHandler,
  ): HTMLElement {
    const dot = createElement("span", { className: `socket__dot socket__dot--${side}` });
    const ref: SocketRef = { nodeId, socketKey: socket.key, side, type: socket.type };
    dot.dataset["node"] = nodeId;
    dot.dataset["socket"] = socket.key;
    dot.dataset["side"] = side;
    dot.dataset["type"] = socket.type;
    dot.style.setProperty("--socket-color", socketTypeColor(socket.type));
    if (onSocketPointerDown !== undefined) {
      dot.addEventListener("pointerdown", (event) => onSocketPointerDown(event, ref));
    }
    this.socketDots.set(`${side}:${socket.key}`, dot);
    return dot;
  }

  private buildLabel(socket: FXSocketMeta, side: SocketSide): HTMLElement {
    const socketSide = side === "output" ? "outputs" : "inputs";
    const text =
      socket.label ??
      nodeSocketLabel(this.nodeType, socketSide, socket.key) ??
      humanizeKey(socket.key);
    return createElement("span", {
      className: side === "output" ? "socket__label socket__label--out" : "socket__label",
      textContent: text,
    });
  }

  private paramRow(node: GraphNode, key: string, parameter: FXParamMeta): NodeRow {
    const label = createElement("span", {
      className: "param__label",
      textContent: nodeParamLabel(this.nodeType, key) ?? humanizeKey(key),
    });
    const control = this.widgets.createParamControl(node, key, parameter);
    // A gradient (color-ramp) or curve editor is a tall widget: stack it under its label as a
    // full-width block spanning several grid rows rather than squeezing it into a field row.
    if (
      parameter.kind === "structural" &&
      (parameter.type === "gradient" || parameter.type === "curve")
    ) {
      const block = createElement("div", { className: "param param--block" }, [label, control]);
      block.addEventListener("pointerdown", (event) => event.stopPropagation());
      const span = parameter.type === "curve" ? CURVE_ROW_SPAN : GRADIENT_ROW_SPAN;
      return { cells: [{ element: block, col: COL_IN_DOT, colEnd: COL_END }], span };
    }
    return this.labelledRow(label, control);
  }

  /**
   * A body parameter row: its label in the input-label column (aligned with the socket names, and
   * leaving the dot column to size on dots alone) and its control filling the centre-to-right
   * lanes.
   */
  private labelledRow(label: HTMLElement, control: HTMLElement): NodeRow {
    return {
      cells: [
        { element: label, col: COL_IN_LABEL },
        { element: centerCell(control), col: COL_CENTER, colEnd: COL_END },
      ],
    };
  }

  private paramNameRow(node: GraphNode, key: string): NodeRow {
    const label = createElement("span", {
      className: "param__label",
      textContent: t("graph.paramName"),
    });
    const input = document.createElement("input");
    input.type = "text";
    input.className = "param__input";
    input.placeholder = t("graph.paramNamePlaceholder");
    input.value = String(node.parameters[key] ?? "");
    // Commit on change (blur / Enter), not per keystroke: the name is the uniform/binding
    // slot, so committing recompiles - debouncing to blur avoids a recompile per character.
    input.addEventListener("change", () => this.onParamChange?.(key, input.value.trim()));
    this.widgets.registerSyncer(key, (value) => {
      if (document.activeElement !== input) {
        input.value = String(value ?? "");
      }
    });
    return this.labelledRow(label, input);
  }
}
