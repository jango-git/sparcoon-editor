/**
 * What a node card needs from the document beyond its own parameters: the attributes, assets and
 * reaction sources its pickers offer, the rows a sink declares slots with, and the key that says
 * when a card has to be rebuilt.
 */

import { assetPicksOf } from "../../domain/assetPicks";
import type { EditorAttribute, EditorGraph, GraphNode } from "../../domain/graphModel";
import {
  attributeNameFromSlot,
  coerceGeometrySource,
  type GraphKind,
  metaFor,
  type metaForNode,
  RENDER_SINK_TYPE,
  type RenderHost,
  SPAWN_SINK_TYPE,
  UPDATE_SINK_TYPE,
} from "../../domain/nodePalette";
import { type InheritCandidate, inheritCandidates } from "../../domain/reactionLinking";
import { graphSignals, signalNameOf } from "../../domain/sinkMeta";
import { declaredVertexAttributes } from "../../domain/vertexAttributeOutputs";
import {
  FX_INHERIT_BUILTIN_DEFAULTS,
  FX_INHERIT_BUILTINS,
  inheritSourceOf,
} from "../../engine/behavior/FXInherit";
import type { FXInheritBuiltin } from "../../engine/behavior/FXInheritPlan";
import type { FXAssetKind } from "../../engine/core/nodes/FXAssetKind";
import type { FXCustomParamMeta } from "../../engine/core/nodes/FXSocketSpec";
import { t } from "../../i18n";
import { offeredVertexAttributes } from "../../model/assets";
import {
  addAttribute,
  addSignal,
  type GraphSlot,
  removeAttribute,
  removeSignal,
  renameAttribute,
  renameSignal,
  replaceNodeParams,
  setAttributeType,
} from "../../model/commands";
import { resolveGraphOwner } from "../../model/editorState";
import {
  libraryAssetNames,
  selectActiveGraphOwner,
  selectMeshAssetNames,
  selectTextureAssets,
} from "../../model/selectors";
import type { Store } from "../../model/store";
import { libraryAssetOptions } from "../assetOptions";
import type { AssetPickerOption } from "../components/assetPicker";
import type { DeclaredSlotEditor } from "./nodeAttributeRow";
import type { VertexAttributeConfig } from "./nodeVertexAttributeRows";
import type { AttributeNodeConfig, TextureAssetOption } from "./nodeView";
import { buildSinkAttributes, buildSinkSignals } from "./sinkAttributes";
import { resolveNodeMeta, socketShapeSignature } from "./typeResolution";

export interface NodeEditorsContext {
  readonly store: Store;
  readonly activeSlot: () => GraphSlot;
  readonly activeKind: () => GraphKind;
  readonly activeGraph: () => EditorGraph;
  readonly activeRenderHost: () => RenderHost;
  readonly scale: () => number;
  /** Makes one node the whole selection. */
  readonly selectOnly: (nodeId: string) => void;
}

export class NodeEditors {
  constructor(private readonly context: NodeEditorsContext) {}

  /**
   * A node's socket-shape signature - a change forces a view rebuild. A behavior sink keys off
   * the graph's attribute set, the surface sink (`$out`) off its render mode and its geometry's
   * kind and variant meshes (a variant shows a slot and a row, its weight is edited in place).
   * Every other node keys off its resolved socket shape plus whatever else can reshape its editor:
   * connected inputs, its `valueType` choice, or what its picker lists (the attributes declared, the
   * attributes to inherit, the library's assets, the picked mesh's vertex attributes).
   */
  public shapeKeyFor(node: GraphNode, graph: EditorGraph): string {
    if (node.type === RENDER_SINK_TYPE) {
      // The host gates the surface sockets (an emitter's sink has `particleTransform`, a mesh's does
      // not), and the reserved sink id is shared across both owners' render graphs - so without the
      // host here the stale sink view survives an emitter<->mesh switch with the wrong sockets.
      // The Geometry parameter's option list also depends on the content library's mesh assets - fold
      // their names in so an upload/delete refreshes the dropdown.
      // JSON-encoded, not comma-joined: an uploaded mesh's name is unsanitized user text (ingestMesh
      // does not identifier-sanitize it, unlike texture names) and could itself contain a comma.
      const geometry = coerceGeometrySource(node.parameters, this.context.activeRenderHost());
      const variantMeshes =
        geometry.kind === "variants" ? geometry.variants.map((variant) => variant.mesh) : [];
      return (
        `renderMode:${String(node.parameters["renderMode"])}|host:${this.context.activeRenderHost()}` +
        `|meshes:${JSON.stringify(selectMeshAssetNames(this.context.store))}` +
        `|geometry:${geometry.kind}|variants:${JSON.stringify(variantMeshes)}`
      );
    }
    if (node.type === SPAWN_SINK_TYPE) {
      return `attrs:${JSON.stringify(graph.attributes)}`;
    }
    if (node.type === UPDATE_SINK_TYPE) {
      return `attrs:${JSON.stringify(graph.attributes)}|signals:${JSON.stringify(graphSignals(graph))}`;
    }
    // A polymorphic node's resolved socket shape (types + component count) drives a
    // rebuild, so recoloring/adding/removing a port on a type or wiring change lands.
    const metadata = resolveNodeMeta(
      this.context.activeKind(),
      node,
      graph,
      graph.attributes,
      this.context.activeRenderHost(),
    );
    const shape = socketShapeSignature(metadata);
    // A wire into an editable input collapses its inline value editor (and a removal expands
    // it), changing the card's rows - fold the node's connected inputs in so it rebuilds.
    const wiredInputs = graph.connections
      .filter((connection) => connection.to.nodeId === node.id)
      .map((connection) => connection.to.socketKey)
      .sort()
      .join(",");
    // `color` and `vec4` resolve to the same vec4 socket, so the signature can't tell them apart,
    // but their inline editors differ (picker vs raw fields) - fold the raw valueType in to rebuild.
    const valueTypeKey =
      metadata === undefined
        ? undefined
        : Object.entries(metadata.params).find(
            ([, parameter]) => parameter.kind === "structural" && parameter.type === "valueType",
          )?.[0];
    const editorShape =
      valueTypeKey === undefined ? "" : `|valueType:${String(node.parameters[valueTypeKey])}`;
    const base = `${shape}|in:${wiredInputs}${editorShape}`;
    if (picks(metadata, "attribute-name")) {
      return `${base}|attrs:${JSON.stringify(this.ownerAttributes())}`;
    }
    if (picks(metadata, "inherit-source")) {
      return `${base}|inherits:${JSON.stringify(this.inheritCandidates())}`;
    }
    // An asset picker lists the library's assets of its kind - an upload, bake or delete refreshes
    // it. JSON, as a mesh name is unsanitized text (see the render sink above).
    const pickedKinds = assetKindsPicked(metadata);
    if (pickedKinds.length > 0) {
      const names = libraryAssetNames(this.context.store.getSource());
      return (
        `${base}|assets:${JSON.stringify(pickedKinds.map((kind) => names[kind]))}` +
        `|vertices:${JSON.stringify(this.vertexAttributesFor(node)?.offered)}`
      );
    }
    // A Texture's picker lists the library's assets and its body previews the chosen
    // one; rebuild when that set changes so a freshly-uploaded (or deleted) texture shows up in
    // the dropdown, and when an asset's dimensions change so a replaced image repaints the preview.
    if (node.type === "texture") {
      const signature = selectTextureAssets(this.context.store)
        .map((asset) => `${asset.name}:${asset.width}x${asset.height}`)
        .join(",");
      return `${base}|assets:${signature}`;
    }
    return base;
  }

  /**
   * For a `custom-attribute` node: the picker config listing the graph's declared
   * attributes (host builtins have their own dedicated `builtin-attribute` node instead, so
   * they never appear here). Choosing one is a structural edit, so it replaces the node (new id).
   */
  public attributeConfigFor(
    metadata: ReturnType<typeof metaForNode>,
    nodeId: string,
  ): AttributeNodeConfig | undefined {
    if (picks(metadata, "inherit-source")) {
      return this.inheritConfigFor(nodeId);
    }
    if (!picks(metadata, "attribute-name")) {
      return undefined;
    }
    return {
      options: this.ownerAttributes().map((attribute) => ({
        name: attribute.name,
        type: attribute.type,
      })),
      onSelect: (option): void => {
        this.replaceNode(nodeId, { name: option.name, type: option.type });
      },
    };
  }

  /** The library's assets of each kind a node's asset picker offers (none for another node). */
  public assetOptions(
    metadata: ReturnType<typeof metaForNode>,
  ): Partial<Record<FXAssetKind, AssetPickerOption[]>> {
    return Object.fromEntries(
      assetKindsPicked(metadata).map((kind) => [
        kind,
        libraryAssetOptions(this.context.store, kind),
      ]),
    );
  }

  /** The vertex attributes declared on a node that samples a mesh, and those its mesh has beside
   *  them (`undefined` for another node). */
  public vertexAttributesFor(node: GraphNode): VertexAttributeConfig | undefined {
    const metadata = metaFor(this.context.activeKind(), node.type);
    if (metadata === undefined || !picks(metadata, "vertex-attributes")) {
      return undefined;
    }
    const declared = declaredVertexAttributes(metadata, node.parameters);
    const taken = [...metadata.outputs.map(({ key }) => key), ...declared.map(({ name }) => name)];
    const picked = assetPicksOf(metadata).map((pick) => node.parameters[pick.key]);
    const mesh = this.context.store
      .getSource()
      .meshAssets.find((asset) => picked.includes(asset.name));
    return {
      declared,
      offered:
        mesh === undefined
          ? []
          : offeredVertexAttributes(mesh.geometry).filter(({ name }) => !taken.includes(name)),
    };
  }

  /** The library's texture assets, offered to a Texture node's picker (empty otherwise). */
  public textureAssetOptions(
    metadata: ReturnType<typeof metaForNode>,
  ): readonly TextureAssetOption[] {
    if (metadata?.type !== "texture") {
      return [];
    }
    return selectTextureAssets(this.context.store).map((asset) => ({
      name: asset.name,
      label: asset.label,
      dataUrl: asset.dataUrl,
    }));
  }

  /** Adds the "declare a new attribute" row to Spawn's card - attributes are declared once, from
   *  Spawn, and the resulting write slot then appears on both phase sinks (see
   *  `mountSinkAttributes`'s caller for the read/write side, shared by both). */
  public mountSinkAttributes(element: HTMLElement, node: GraphNode): void {
    const rows =
      node.type === SPAWN_SINK_TYPE
        ? buildSinkAttributes(
            (name, type) => addAttribute(this.context.store, "behaviorGraph", name, type),
            (): number => this.context.scale(),
          )
        : node.type === UPDATE_SINK_TYPE
          ? buildSinkSignals((name) => addSignal(this.context.store, name))
          : undefined;
    if (rows === undefined) {
      return;
    }
    // The card's fixed (grid-snapped) height covers only the sockets; let it grow to fit
    // the add row below them.
    element.style.height = "auto";
    element.append(rows);
  }

  /** The declared slots a sink's card edits in place: attributes on Spawn, signals on Update. An
   *  attribute's row on Update stays a plain, wireable input. */
  public declaredSlotsFor(node: GraphNode): DeclaredSlotEditor[] {
    if (node.type === SPAWN_SINK_TYPE) {
      return [this.attributeEditor()];
    }
    return node.type === UPDATE_SINK_TYPE ? [this.signalEditor()] : [];
  }

  /**
   * For an `inherited-attribute` node: the picker config listing the core fields a dying particle
   * hands over and every attribute its emitter's reaction sources declare. Choosing one is a
   * structural edit, so it replaces the node (new id), its default reset to the field's.
   */
  private inheritConfigFor(nodeId: string): AttributeNodeConfig {
    const builtins = FX_INHERIT_BUILTINS.map((field) => ({
      name: field,
      type: "float",
      value: `builtin:${field}`,
      label: t("graph.inheritBuiltin", { field }),
    }));
    const attributes = this.inheritCandidates().map((candidate) => ({
      name: candidate.name,
      type: candidate.type,
      value: `attribute:${candidate.name}:${candidate.type}`,
      label: `${candidate.name} (${candidate.type})`,
    }));
    const parameters = this.context.activeGraph().nodes[nodeId]?.parameters ?? {};
    const source = inheritSourceOf(parameters);
    const current =
      source.kind === "builtin"
        ? `builtin:${source.field}`
        : `attribute:${source.name}:${String(parameters["type"])}`;
    return {
      options: [...builtins, ...attributes],
      current,
      onSelect: (option): void => {
        const builtin = option.value?.startsWith("builtin:") === true;
        this.replaceNode(nodeId, {
          source: builtin ? "builtin" : "attribute",
          name: option.name,
          type: option.type,
          value: builtin ? FX_INHERIT_BUILTIN_DEFAULTS[option.name as FXInheritBuiltin] : 0,
        });
      },
    };
  }

  /** What the active emitter can inherit from its reactions' sources (see `inheritCandidates`). */
  private inheritCandidates(): readonly InheritCandidate[] {
    const scene = this.context.store.getSource().scene;
    const owner = resolveGraphOwner(scene);
    return owner?.kind === "emitter" ? inheritCandidates(scene.emitters, owner.id) : [];
  }

  /** Replaces a node with `patch`ed params (a structural edit). */
  private replaceNode(nodeId: string, patch: Readonly<Record<string, unknown>>): void {
    const newId = replaceNodeParams(this.context.store, this.context.activeSlot(), nodeId, patch);
    if (newId !== undefined) {
      this.context.selectOnly(newId);
    }
  }

  private attributeEditor(): DeclaredSlotEditor {
    return {
      nameOf: attributeNameFromSlot,
      onRename: (oldName, newName) =>
        renameAttribute(this.context.store, "behaviorGraph", oldName, newName),
      onRemove: (name) => removeAttribute(this.context.store, "behaviorGraph", name),
      onSetType: (name, type) => setAttributeType(this.context.store, "behaviorGraph", name, type),
      removeTitle: t("graph.removeAttributeTitle"),
      removeTip: (name) => t("graph.removeAttributeTip", { name }),
    };
  }

  private signalEditor(): DeclaredSlotEditor {
    return {
      nameOf: signalNameOf,
      onRename: (oldName, newName) => renameSignal(this.context.store, oldName, newName),
      onRemove: (name) => removeSignal(this.context.store, name),
      removeTitle: t("graph.removeSignalTitle"),
      removeTip: (name) => t("graph.removeSignalTip", { name }),
    };
  }

  /** The particle attributes the active owner declares - none for a VFX mesh. */
  private ownerAttributes(): readonly EditorAttribute[] {
    return selectActiveGraphOwner(this.context.store).behaviorGraph?.attributes ?? [];
  }
}

/** Whether a node of `metadata` has a picker of `kind`. */
function picks(metadata: ReturnType<typeof metaForNode>, kind: FXCustomParamMeta["kind"]): boolean {
  return metadata?.customParams?.some((parameter) => parameter.kind === kind) === true;
}

/** The asset kinds a node of `metadata` picks (Random Mesh Point a mesh, SDF Sample a volume, the
 *  surface sink's variants meshes). */
function assetKindsPicked(metadata: ReturnType<typeof metaForNode>): FXAssetKind[] {
  return [...new Set(assetPicksOf(metadata).map((pick) => pick.kind))];
}
