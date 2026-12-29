/**
 * Node editor for the active graph. Reconciles views by id on each source change, so an unrelated
 * edit or undo never destroys a node being dragged. Wires are drawn on one SVG surface in graph
 * coordinates.
 */

import { bindingSinkId } from "../../domain/graphEdges";
import type { EditorGraph, GraphNode, GraphPosition } from "../../domain/graphModel";
import { createEmptyGraph, isKeyframeValue } from "../../domain/graphModel";
import { computeNodeOperations, isCountedNodeType } from "../../domain/graphStats";
import type { CommentMembers } from "../../domain/layout/commentGather";
import type { FXNodeMeta, FXSocketMeta, GraphKind, RenderHost } from "../../domain/nodePalette";
import {
  isFakeNodeType,
  isMeshExcludedRenderNode,
  isStripExcludedRenderNode,
  isStripHost,
  isTimelineValueType,
  paletteForKind,
  readSpawnSinkConfig,
  ROUTE_TYPE,
  searchTagsFor,
} from "../../domain/nodePalette";
import { isSink } from "../../domain/sinks";
import { nodeDescription, nodeLabel, nodeSearchTags } from "../../i18n/nodeText";
import {
  addCatalogNode,
  arrangeActiveGraph,
  connectSockets,
  dissolveRoute,
  gatherIntoNewComment,
  type GraphFragment,
  type GraphSlot,
  moveCommentGroup,
  moveNodes,
  pasteFragment,
  removeComment,
  removeNode,
  renameComment,
  setKeyframe,
  updateNodeParam,
} from "../../model/commands";
import { emitterEntity, vfxMeshEntity } from "../../model/entity";
import { GRAPH_SLOTS, renderHostFor, stripSlot } from "../../model/graphSlots";
import {
  selectActiveGraphOwner,
  selectBehaviorGraph,
  selectGraphStatus,
  selectMeshAssetNames,
  selectSinkOperations,
} from "../../model/selectors";
import type { Store } from "../../model/store";
import type { TransportStore } from "../../model/transport";
import { WheelDirectionLock } from "../../util/wheelDirectionLock";
import { createPaletteAccess } from "../components/paletteAccess";
import { createElement, SVG_NAMESPACE } from "../dom";
import type { EditorContext } from "../editorContext";
import type { Keymap } from "../focus/keymap";
import { EditorPanel } from "../focus/panelFocus";
import { GraphMode, type GraphViewState } from "../graphViewState";
import { InputMode, type InputModeState } from "../inputMode";
import { beginPointerDrag } from "../primitives/drag";
import { AddNodeMenu } from "./addNodeMenu";
import { CommentGestures } from "./commentGestures";
import { CommentView } from "./commentView";
import { GraphCamera } from "./graphCamera";
import { applyErrorHighlights as paintErrorHighlights } from "./graphErrorHighlights";
import { GraphKnife, type KnifeContext } from "./graphKnife";
import { GraphMarquee } from "./graphMarquee";
import {
  dottedGridTarget,
  type GraphPoint,
  type GraphRect,
  GraphViewport,
  htmlLayerTarget,
  svgGroupTarget,
} from "./graphViewport";
import { GRID_SIZE, snapToGrid } from "./grid";
import { NodeEditors, type NodeEditorsContext } from "./nodeEditors";
import { NodeView, type SocketRef } from "./nodeView";
import { ROUTE_GEOMETRY, RouteView } from "./routeView";
import { acceptedGenericTypesForMeta, inputAcceptsSource } from "./socketCompat";
import { carriedTypeForRoute, resolveNodeMeta } from "./typeResolution";
import { WireGesture, type WireGestureContext } from "./wireGesture";
import { collectEdges, computeSocketFills, edgeNearPoint, type GraphEdge } from "./wireHitTest";
import { WireRenderer } from "./wireRenderer";

const DRAG_THRESHOLD = 3;

/**
 * Right-drag (pan) deadzone: a click that wobbles less than this many pixels before release
 * still counts as a plain right-click (opening the add-node menu) rather than starting a pan,
 * so a small twitch while clicking never scrolls the graph.
 */
const PAN_DEADZONE = 8;

const WIRE_HIT_TOLERANCE = 6;

/**
 * The input socket keys carrying a wire, extracted from a node's `${side}:${key}` fill set
 * (see {@link GraphCanvas.computeSocketFills}). The node view uses this to collapse the
 * inline value editor of any editable input that is connected.
 */
function connectedInputKeys(fill: ReadonlySet<string> | undefined): ReadonlySet<string> {
  const keys = new Set<string>();
  if (fill !== undefined) {
    for (const entry of fill) {
      if (entry.startsWith("input:")) {
        keys.add(entry.slice("input:".length));
      }
    }
  }
  return keys;
}

export class GraphCanvas {
  private readonly nodeLayer: HTMLElement;
  /** The camera group of the wire surface; every edge is drawn into it in graph coordinates. */
  private readonly wireLayer: SVGGElement;
  private readonly marquee: HTMLElement;
  /** Screen-space SVG overlay drawing the knife stroke while Alt-dragging to cut wires. */
  private readonly knife: SVGSVGElement;
  private readonly viewport: GraphViewport;
  private readonly menu = new AddNodeMenu();
  private readonly nodeViews = new Map<string, NodeView>();
  /** Each node's own operations in the active graph, as of its last render. */
  private nodeCosts: ReadonlyMap<string, number> = new Map();
  /** Route (reroute knot) views, keyed by their node id (routes live in `graph.nodes`). */
  private readonly routeViews = new Map<string, RouteView>();
  /** Comment-box views, keyed by comment id; rendered on {@link commentLayer} behind the nodes. */
  private readonly commentViews = new Map<string, CommentView>();
  /** The back layer (graph coordinates, behind wires and nodes) that holds the comment boxes. */
  private readonly commentLayer: HTMLElement;
  /** Per-view socket-shape signature; a change (render sink material) forces a rebuild. */
  private readonly shapeKeys = new Map<string, string>();
  /** Selected node/route ids and selected comment ids (comments never overlap node ids). */
  private readonly selected = new Set<string>();
  private readonly selectedComments = new Set<string>();
  /**
   * Copied fragment (nodes/routes + internal edges + comments), tagged with its source graph and
   * its group AABB centre (in copy-time coords) so a paste can land that centre under the cursor.
   */
  private clipboard:
    (GraphFragment & { readonly slot: GraphSlot; readonly center: GraphPoint }) | undefined;
  /** Last pointer position over the canvas (client coords), so paste/"c" land under the cursor. */
  private lastPointer: { x: number; y: number } | undefined;
  /** The graph owner (emitter or mesh) whose graph is currently shown, as `kind:id`; a change
   *  clears cross-owner selection. */
  private activeOwnerKey: string | undefined = undefined;

  private readonly store: Store;
  private readonly transport: TransportStore;
  private readonly inputMode: InputModeState;
  private readonly wireRenderer: WireRenderer;
  /** Per-graph camera memory (pan/zoom per emitter+mode) and deferred frame-to-fit. */
  private readonly camera: GraphCamera;
  private readonly knifeGesture: GraphKnife;
  private readonly marqueeGesture: GraphMarquee;
  private readonly commentGestures: CommentGestures;
  private readonly wireGesture: WireGesture;
  private readonly nodeEditors: NodeEditors;
  /** Guards mouse-wheel zoom against a spurious single-notch direction flip (mouse mode only). */
  private readonly wheelDirection = new WheelDirectionLock();

  constructor(
    private readonly root: HTMLElement,
    context: EditorContext,
    private readonly graphView: GraphViewState,
  ) {
    this.store = context.store;
    this.transport = context.transport;
    this.inputMode = context.inputMode;
    const { router } = context;
    // Three sibling layers, back to front: comment boxes (a background annotation the graph is
    // drawn over), the wire surface, then the node cards. Stacking is DOM order alone.
    this.commentLayer = createElement("div", { className: "graph__comments" });
    // Canvas-sized surface with the camera on an inner group: Blink skips painting an SVG root
    // whose viewport is empty, so a zero-sized surface drawing through overflow paints nothing.
    const wireSurface = document.createElementNS(SVG_NAMESPACE, "svg");
    wireSurface.setAttribute("class", "graph__wires");
    this.wireLayer = document.createElementNS(SVG_NAMESPACE, "g");
    wireSurface.append(this.wireLayer);
    this.nodeLayer = createElement("div", { className: "graph__nodes" });
    this.marquee = createElement("div", { className: "graph__marquee" });
    this.marquee.style.display = "none";
    this.knife = document.createElementNS(SVG_NAMESPACE, "svg");
    this.knife.setAttribute("class", "graph__knife");
    this.knife.style.display = "none";
    this.root.append(this.commentLayer, wireSurface, this.nodeLayer, this.marquee, this.knife);
    this.viewport = new GraphViewport([
      htmlLayerTarget(this.commentLayer),
      svgGroupTarget(this.wireLayer),
      htmlLayerTarget(this.nodeLayer),
      dottedGridTarget(this.root),
    ]);
    this.wireRenderer = new WireRenderer(
      this.wireLayer,
      (nodeId, socketKey, side) => this.socketCenter(nodeId, socketKey, side),
      (binding) => bindingSinkId(this.activeKind(), binding),
    );
    this.camera = new GraphCamera(this.root, () => this.frameGraph());
    const knifeContext: KnifeContext = {
      knife: this.knife,
      root: this.root,
      store: this.store,
      activeSlot: () => this.activeSlot(),
      graphPoint: (clientX, clientY) => this.graphPoint(clientX, clientY),
      edgeNearPoint: (point) => this.edgeNearPoint(point),
      collectEdges: () => this.collectEdges(),
    };
    this.knifeGesture = new GraphKnife(knifeContext);
    this.marqueeGesture = new GraphMarquee({
      marquee: this.marquee,
      root: this.root,
      nodeViews: this.nodeViews,
      routeViews: this.routeViews,
      commentViews: this.commentViews,
      selected: this.selected,
      selectedComments: this.selectedComments,
      refreshSelection: (): void => this.refreshSelection(),
    });
    const wireContext: WireGestureContext = {
      store: this.store,
      root: this.root,
      activeSlot: () => this.activeSlot(),
      activeKind: () => this.activeKind(),
      activeGraph: () => this.activeGraph(),
      activeRenderHost: () => this.activeRenderHost(),
      graphPoint: (clientX, clientY) => this.graphPoint(clientX, clientY),
      socketCenter: (nodeId, socketKey, side) => this.socketCenter(nodeId, socketKey, side),
      redrawWires: () => this.redrawWires(),
      openAddMenuFromOutput: (output, clientX, clientY) =>
        this.openAddMenuFromOutput(output, clientX, clientY),
    };
    this.wireGesture = new WireGesture(wireContext);
    const editorsContext: NodeEditorsContext = {
      store: this.store,
      activeSlot: () => this.activeSlot(),
      activeKind: () => this.activeKind(),
      activeGraph: () => this.activeGraph(),
      activeRenderHost: () => this.activeRenderHost(),
      scale: () => this.viewport.scale,
      selectOnly: (nodeId) => {
        this.selected.clear();
        this.selected.add(nodeId);
      },
    };
    this.nodeEditors = new NodeEditors(editorsContext);
    this.commentGestures = new CommentGestures({
      store: this.store,
      activeSlot: (): GraphSlot => this.activeSlot(),
      activeGraph: (): EditorGraph => this.activeGraph(),
      root: this.root,
      scale: (): number => this.viewport.scale,
      nodeViews: this.nodeViews,
      routeViews: this.routeViews,
      commentViews: this.commentViews,
      selected: this.selected,
      selectedComments: this.selectedComments,
      refreshSelection: (): void => this.refreshSelection(),
      redrawWires: (): void => this.redrawWires(),
      boundsOf: (nodeIds, commentIds): GraphRect | undefined => this.boundsOf(nodeIds, commentIds),
    });

    // A right-click opens the add-node menu; right-drag pans (see onBackgroundPointerDown). The
    // browser's native context menu is suppressed app-wide in the composition root (main.ts).
    this.root.addEventListener("wheel", (event) => this.onWheel(event), { passive: false });
    this.root.addEventListener("pointerdown", (event) => this.onBackgroundPointerDown(event));
    // Track the cursor so a keyboard paste / comment-wrap places its result under the pointer.
    this.root.addEventListener("pointermove", (event) => {
      this.lastPointer = { x: event.clientX, y: event.clientY };
    });
    // Editing shortcuts fire only while the graph is the active panel; the router applies this
    // keymap then, and shares the editable-target guard (a focused field owns its keystrokes).
    router.registerPanel(EditorPanel.Graph, this.keymap());

    // Socket centres are measured from the live DOM, which reads 0x0 until the panel has
    // laid out (e.g. right after a reload, or while the graph tab is first shown). Redraw
    // the wires whenever the canvas resizes so a fresh load never leaves them collapsed at
    // the origin.
    new ResizeObserver(() => {
      this.redrawWires();
      // A first non-zero layout (fresh load, or the graph tab becoming visible) is when a
      // pending "frame on open" can finally measure the nodes and fit them.
      this.camera.maybeFrame();
    }).observe(this.root);

    this.store.events.sourceStructureChanged.on(() => this.render());
    this.store.events.sourceViewChanged.on(() => this.render());
    // A recompute may flip nodes in/out of the compiler's error set without any structural
    // change (e.g. the *other* graph was fixed), so repaint the highlights on every derive.
    this.store.events.derivedChanged.on(() => {
      this.applyErrorHighlights();
      this.showCosts();
    });
    this.graphView.onChange(() => {
      this.selected.clear();
      this.selectedComments.clear();
      this.render();
    });

    this.render();
    // A node card's width can still change after this first render: NodeView.finalizeSize
    // measures with fallback-font metrics on first paint (the web font loads async) and
    // re-snaps its own width once the real font is ready, which shifts that card's socket dots.
    // Nothing else observes that per-node resize (the ResizeObserver above only watches this
    // root, whose own box does not change when a child card resizes), so a wire drawn on the
    // first render points at a pre-font-load dot position until some later edit happens to
    // redraw it. Redraw once more here, after every initial node view's own re-snap (registered
    // by the `this.render()` call just above) has had a chance to run first.
    const fonts = document.fonts as FontFaceSet | undefined;
    if (fonts !== undefined) {
      fonts.ready.then(() => this.redrawWires()).catch(() => {});
    }
  }

  /**
   * Selects and frames the node. An unknown id is a no-op, since an error message can outlive its
   * node.
   */
  public focusNode(nodeId: string): void {
    const rectangle = this.boundsOf([nodeId], []);
    if (rectangle === undefined) {
      return;
    }
    this.selected.clear();
    this.selectedComments.clear();
    this.selected.add(nodeId);
    this.refreshSelection();
    this.viewport.frameRect(rectangle, this.root.getBoundingClientRect());
    this.redrawWires();
  }

  /**
   * Auto-lays out the graph on screen (`domain/layout/arrangeGraph.ts`) from its cards and comments
   * as drawn - one undo step - then frames the result.
   */
  public arrange(): void {
    arrangeActiveGraph(this.store, this.activeSlot(), {
      grid: GRID_SIZE,
      route: ROUTE_GEOMETRY,
      measure: (nodeId) => {
        const view = this.nodeViews.get(nodeId);
        if (view === undefined) {
          throw new Error(`No card on the canvas for node "${nodeId}"`);
        }
        return view.layoutMetrics();
      },
      commentHeader: (comment, width) => {
        const view = this.commentViews.get(comment.id);
        if (view === undefined) {
          throw new Error(`No box on the canvas for comment "${comment.id}"`);
        }
        return view.headerHeight(width);
      },
    });
    this.selected.clear();
    this.selectedComments.clear();
    this.refreshSelection();
    this.frameGraph();
  }

  /**
   * Gathers nodes and comments into a new comment, measured as drawn (`commentGather.ts`), and
   * returns its id. One undo step.
   */
  public gatherIntoComment(text: string, members: CommentMembers): string {
    const id = gatherIntoNewComment(this.store, this.activeSlot(), text, members, {
      grid: GRID_SIZE,
      sizeOf: (nodeId) => {
        const element = (this.nodeViews.get(nodeId) ?? this.routeViews.get(nodeId))?.element;
        if (element === undefined) {
          throw new Error(`No card on the canvas for node "${nodeId}"`);
        }
        return { width: element.offsetWidth, height: element.offsetHeight };
      },
    });
    this.frameGraph();
    return id;
  }

  private activeSlot(): GraphSlot {
    return GRAPH_SLOTS[this.graphView.mode].slot;
  }

  private activeKind(): GraphKind {
    return GRAPH_SLOTS[this.graphView.mode].kind;
  }

  /** Which render entity the active graph drives - reshapes the surface sink (mesh, particle, or
   *  an emitter's trail or ribbon). */
  private activeRenderHost(): RenderHost {
    return renderHostFor(selectActiveGraphOwner(this.store).kind, this.graphView.mode);
  }

  /** The add-node palette for the active graph, minus the particle-only nodes on a VFX mesh. */
  private paletteForActive(): readonly FXNodeMeta[] {
    const palette = paletteForKind(this.activeKind());
    const host = this.activeRenderHost();
    if (host === "mesh") {
      return palette.filter((metadata) => !isMeshExcludedRenderNode(metadata));
    }
    if (isStripHost(host)) {
      return palette.filter((metadata) => !isStripExcludedRenderNode(metadata));
    }
    return palette;
  }

  private activeGraph(): EditorGraph {
    const mode = this.graphView.mode;
    if (mode === GraphMode.Behavior) {
      return selectBehaviorGraph(this.store);
    }
    return selectActiveGraphOwner(this.store)[GRAPH_SLOTS[mode].slot] ?? createEmptyGraph();
  }

  /** Each badge: a node's own operations, and under a sink what the active graph compiled to. */
  private showCosts(): void {
    const owner = selectActiveGraphOwner(this.store);
    const compiled = selectSinkOperations(this.store, owner.id, this.graphView.mode);
    const graph = this.activeGraph();
    for (const [id, view] of this.nodeViews) {
      const node = graph.nodes[id];
      if (node !== undefined) {
        view.setCost(isSink(node) ? compiled?.[id] : this.nodeCosts.get(id));
      }
    }
  }

  private render(): void {
    const owner = selectActiveGraphOwner(this.store);
    // A VFX mesh has no behavior graph: force the Render view. setMode fires onChange -> render()
    // again, so return and let that pass draw the graph.
    if (owner.kind === "vfxMesh" && this.graphView.mode !== GraphMode.Render) {
      this.graphView.setMode(GraphMode.Render);
      return;
    }
    // Likewise an emitter whose trail or ribbon is off (removed, or never added) has no graph to
    // show for it.
    const mode = this.graphView.mode;
    if (isStripHost(mode) && owner[stripSlot(mode)] === undefined) {
      this.graphView.setMode(GraphMode.Render);
      return;
    }
    // Switching the active graph owner swaps in a different graph whose nodes are unrelated to the
    // current selection, so drop any selection carried over from the previous owner.
    const ownerKey = `${owner.kind}:${owner.id}`;
    if (ownerKey !== this.activeOwnerKey) {
      this.activeOwnerKey = ownerKey;
      this.selected.clear();
      this.selectedComments.clear();
    }
    // Switching graphs (a different object, or this object's other graph) re-frames on the whole
    // graph - the "f" gesture - rather than restoring a remembered pan/zoom. Deferred inside
    // switchTo until the freshly-built nodes can be measured.
    this.camera.switchTo(`${ownerKey}:${this.graphView.mode}`);
    const graph = this.activeGraph();
    // Connectivity up front: it decides which editable-input value editors collapse, so a
    // node's view is (re)built against its current connected inputs and repainted below.
    const fills = computeSocketFills(graph, (binding) => bindingSinkId(this.activeKind(), binding));
    const noFills: ReadonlySet<string> = new Set();
    // One palette bridge for every node built this pass - it only closes over `this.store`, so
    // there is nothing per-node to vary.
    const paletteAccess = createPaletteAccess(this.store);
    this.nodeCosts = computeNodeOperations(this.activeKind(), graph, {
      host: this.activeRenderHost(),
      simulationSpace:
        owner.behaviorGraph === undefined
          ? "world"
          : readSpawnSinkConfig(owner.behaviorGraph).simulationSpace,
    });

    for (const [id, view] of this.nodeViews) {
      const node = graph.nodes[id];
      // Drop a view whose node left the graph, or whose socket shape changed (the render
      // sink's material, a behavior sink's attribute set, or an editable input gaining/
      // losing a wire) so it is rebuilt below.
      if (
        node === undefined ||
        this.shapeKeys.get(id) !== this.nodeEditors.shapeKeyFor(node, graph)
      ) {
        view.dispose();
        view.element.remove();
        this.nodeViews.delete(id);
        this.shapeKeys.delete(id);
        if (node === undefined) {
          this.selected.delete(id);
        }
      }
    }

    for (const node of Object.values(graph.nodes)) {
      // Routes are fake nodes with their own lightweight view; reconciled below.
      if (isFakeNodeType(node.type)) {
        continue;
      }
      let view = this.nodeViews.get(node.id);
      if (view === undefined) {
        const nodeId = node.id;
        const metadata = resolveNodeMeta(
          this.activeKind(),
          node,
          graph,
          graph.attributes,
          this.activeRenderHost(),
          selectMeshAssetNames(this.store),
        );
        view = new NodeView(node, metadata, {
          onParamChange: (key, value): void => {
            updateNodeParam(this.store, this.activeSlot(), nodeId, key, value);
          },
          // Live preview during a scrub/drag, never touching undo history (see updateNodeParam's
          // `live` param) - omitted entirely for the behavior graph, whose params then report
          // nothing until the gesture's final onParamChange above (per the user's own request: a
          // behavior-graph edit forces a full simulation rebuild, so it must not run mid-drag).
          onLiveParamChange:
            this.activeSlot() === "behaviorGraph"
              ? undefined
              : (key, value): void =>
                  updateNodeParam(this.store, this.activeSlot(), nodeId, key, value, true),
          attribute: this.nodeEditors.attributeConfigFor(metadata, nodeId),
          onSocketPointerDown: (event, socket): void => {
            this.wireGesture.onSocketPointerDown(event, socket);
          },
          connectedInputs: connectedInputKeys(fills.get(nodeId)),
          textureAssets: this.nodeEditors.textureAssetOptions(metadata),
          declaredSlots: this.nodeEditors.declaredSlotsFor(node),
          costBadge: isSink(node)
            ? "sink"
            : isCountedNodeType(this.activeKind(), node.type)
              ? "node"
              : undefined,
          paletteAccess,
          scale: (): number => this.viewport.scale,
          assetOptions: this.nodeEditors.assetOptions(metadata),
          vertexAttributes: this.nodeEditors.vertexAttributesFor(node),
        });
        if (isSink(node)) {
          view.element.classList.add("node--output");
        } else if (isTimelineValueType(node.type)) {
          view.element.classList.add("node--timeline-value");
        }
        this.nodeEditors.mountSinkAttributes(view.element, node);
        view.element.addEventListener("pointerdown", (event) =>
          this.onNodePointerDown(event, node.id),
        );
        this.nodeLayer.append(view.element);
        view.finalizeSize();
        this.nodeViews.set(node.id, view);
        this.shapeKeys.set(node.id, this.nodeEditors.shapeKeyFor(node, graph));
      }
      view.update(node, this.selected.has(node.id));
    }
    this.showCosts();

    for (const [id, view] of this.nodeViews) {
      view.applySocketFills(fills.get(id) ?? noFills);
    }

    this.reconcileRoutes(graph, fills, noFills);
    this.reconcileComments(graph);

    // Rebuilt views start clean, so (re)apply the current compiler-error highlights against
    // them - a mode switch or structural edit lands here before the next derive arrives.
    this.applyErrorHighlights();
    this.redrawWires();
  }

  private applyErrorHighlights(): void {
    const status = selectGraphStatus(this.store, this.graphView.mode);
    paintErrorHighlights(this.nodeViews, status);
  }

  /** Builds/updates/drops the route (reroute knot) views to match the graph's route nodes. */
  private reconcileRoutes(
    graph: EditorGraph,
    fills: Map<string, Set<string>>,
    noFills: ReadonlySet<string>,
  ): void {
    for (const [id, view] of this.routeViews) {
      if (graph.nodes[id]?.type !== ROUTE_TYPE) {
        view.element.remove();
        this.routeViews.delete(id);
        this.selected.delete(id);
      }
    }
    for (const node of Object.values(graph.nodes)) {
      if (node.type !== ROUTE_TYPE) {
        continue;
      }
      let view = this.routeViews.get(node.id);
      if (view === undefined) {
        view = new RouteView(node.id, (event, socket) =>
          this.wireGesture.onSocketPointerDown(event, socket),
        );
        view.element.addEventListener("pointerdown", (event) =>
          this.onNodePointerDown(event, node.id),
        );
        this.nodeLayer.append(view.element);
        this.routeViews.set(node.id, view);
      }
      view.setPosition(node.position.x, node.position.y);
      view.setSelected(this.selected.has(node.id));
      view.applyType(carriedTypeForRoute(this.activeKind(), graph, node.id));
      view.applySocketFills(fills.get(node.id) ?? noFills);
    }
  }

  /** Builds/updates/drops the comment-box views to match the graph's comments. */
  private reconcileComments(graph: EditorGraph): void {
    const comments = graph.comments;
    const present = new Set(comments.map((comment) => comment.id));
    for (const [id, view] of this.commentViews) {
      if (!present.has(id)) {
        view.element.remove();
        this.commentViews.delete(id);
        this.selectedComments.delete(id);
      }
    }
    for (const comment of comments) {
      let view = this.commentViews.get(comment.id);
      if (view === undefined) {
        const commentId = comment.id;
        view = new CommentView({
          onHeaderPointerDown: (event): void =>
            this.commentGestures.onHeaderPointerDown(event, commentId),
          onHandlePointerDown: (event, corner): void =>
            this.commentGestures.onResize(event, commentId, corner),
          onRename: (text): void => renameComment(this.store, this.activeSlot(), commentId, text),
        });
        this.commentLayer.append(view.element);
        this.commentViews.set(comment.id, view);
      }
      view.setPosition(comment.position.x, comment.position.y);
      view.setSize(comment.size.width, comment.size.height);
      view.setText(comment.text);
      view.setSelected(this.selectedComments.has(comment.id));
    }
  }

  private refreshSelection(): void {
    for (const [id, view] of this.nodeViews) {
      view.element.classList.toggle("node--selected", this.selected.has(id));
    }
    for (const [id, view] of this.routeViews) {
      view.setSelected(this.selected.has(id));
    }
    for (const [id, view] of this.commentViews) {
      view.setSelected(this.selectedComments.has(id));
    }
  }

  private openAddMenu(clientX: number, clientY: number): void {
    const snapped = this.snappedGraphPoint(clientX, clientY);
    // Only real (compiled) nodes are listed; routes and comments are created by hotkey.
    const items = this.paletteForActive().map((metadata) => ({
      type: metadata.type,
      label: nodeLabel(metadata.type) ?? metadata.type,
      tags: [...searchTagsFor(metadata), ...nodeSearchTags(metadata.type)],
      description: nodeDescription(metadata.type, { domain: metadata.domain }),
    }));
    this.menu.open(clientX, clientY, items, (type) => {
      this.spawnAndSelect(type, snapped);
    });
  }

  /**
   * A wire dragged out of an OUTPUT socket and dropped in empty space: opens the add-node menu
   * filtered to nodes that accept the dragged type on some input, and on pick spawns the node
   * already wired from `output` into its first compatible input. Nodes with no matching input
   * are omitted entirely, so the list only offers valid destinations for this value.
   */
  private openAddMenuFromOutput(output: SocketRef, clientX: number, clientY: number): void {
    const snapped = this.snappedGraphPoint(clientX, clientY);
    // Pair each eligible node with the first input that accepts the dragged type; the pick wires
    // straight into it. Generic inputs list as "T" in the unresolved metadata and accept anything.
    const candidates = this.paletteForActive()
      .map((metadata) => ({
        metadata,
        input: metadata.inputs.find((socket) =>
          inputAcceptsSource(output.type, socket.type, acceptedGenericTypesForMeta(metadata)),
        ),
      }))
      .filter(
        (entry): entry is { metadata: FXNodeMeta; input: FXSocketMeta } =>
          entry.input !== undefined,
      );
    const items = candidates.map(({ metadata }) => ({
      type: metadata.type,
      label: nodeLabel(metadata.type) ?? metadata.type,
      tags: [...searchTagsFor(metadata), ...nodeSearchTags(metadata.type)],
      description: nodeDescription(metadata.type, { domain: metadata.domain }),
    }));
    this.menu.open(
      clientX,
      clientY,
      items,
      (type) => {
        const id = this.spawnAndSelect(type, snapped);
        const input = candidates.find((entry) => entry.metadata.type === type)?.input;
        if (id !== undefined && input !== undefined) {
          connectSockets(this.store, this.activeSlot(), output, {
            nodeId: id,
            socketKey: input.key,
          });
        }
      },
      // Drop the suspended ghost wire once the menu closes - whether a node was picked (the real
      // edge replaces it) or the menu was dismissed (Escape / outside click).
      () => this.wireGesture.release(),
    );
  }

  /** The grid-snapped graph point under a screen coordinate (where an added node drops). */
  private snappedGraphPoint(clientX: number, clientY: number): GraphPosition {
    const graphPoint = this.viewport.screenToGraph(
      clientX,
      clientY,
      this.root.getBoundingClientRect(),
    );
    return { x: snapToGrid(graphPoint.x), y: snapToGrid(graphPoint.y) };
  }

  private spawnAndSelect(type: string, position: GraphPosition): string | undefined {
    const id = addCatalogNode(this.store, this.activeSlot(), type, position);
    if (id !== undefined) {
      this.selected.clear();
      this.selectedComments.clear();
      this.selected.add(id);
      this.refreshSelection();
    }
    return id;
  }

  /**
   * Wheel handling, mode-dependent. On a **trackpad**, a plain two-finger scroll pans
   * (the browser reports it as a wheel with `deltaX`/`deltaY`) and a pinch arrives as a
   * `ctrlKey` wheel that zooms. On a **mouse**, the wheel zooms in discrete steps. A pinch
   * (`ctrlKey`) always zooms smoothly, in either mode.
   */
  private onWheel(event: WheelEvent): void {
    event.preventDefault();
    const bounds = this.root.getBoundingClientRect();
    if (this.inputMode.mode === InputMode.Touchpad && !event.ctrlKey) {
      // Two-finger scroll: pan the view opposite the scroll delta so the graph follows the fingers.
      this.viewport.panBy(-event.deltaX, -event.deltaY);
      return;
    }
    // Pinch-zoom (ctrlKey) scales continuously with the gesture; a mouse wheel steps by a fixed
    // factor so each notch is a predictable zoom. The mouse notch runs through the direction lock
    // so a stray reverse notch does not flip the zoom mid-gesture.
    const factor = event.ctrlKey
      ? Math.exp(-event.deltaY * 0.01)
      : this.wheelDirection.resolve(event.deltaY, event.timeStamp) < 0
        ? 1.1
        : 1 / 1.1;
    this.viewport.zoomAt(event.clientX, event.clientY, bounds, factor);
  }

  /**
   * Empty-space press. The **right** button pans on drag and opens the add-node menu on a
   * plain click (no drag); the **left** button rubber-band-selects on drag and clears the
   * selection on a plain click. (Presses on a node/socket are handled there and never reach
   * here for the left button; right-button presses bubble up so a pan can start anywhere.)
   */
  private onBackgroundPointerDown(event: PointerEvent): void {
    if (event.button === 2) {
      this.beginRightDrag(event);
    } else if (event.button === 0 && event.altKey) {
      // Alt on empty space is the wire-editing gesture: a click on a wire inserts a route,
      // a drag draws a knife stroke that cuts every wire it crosses.
      this.knifeGesture.begin(event);
    } else if (event.button === 0) {
      this.marqueeGesture.begin(event);
    }
  }

  /** Right-button gesture: pan past the drag threshold, else open the add-node menu. */
  private beginRightDrag(event: PointerEvent): void {
    let lastX = event.clientX;
    let lastY = event.clientY;
    beginPointerDrag(this.root, event, {
      threshold: PAN_DEADZONE,
      capture: false,
      onMove: (move) => {
        // Wires live inside the transformed content layer, so they pan with it - no redraw.
        this.viewport.panBy(move.clientX - lastX, move.clientY - lastY);
        lastX = move.clientX;
        lastY = move.clientY;
      },
      onEnd: (up, dragged) => {
        if (!dragged) {
          this.openAddMenu(up.clientX, up.clientY);
        }
      },
    });
  }

  /** Every drawn edge with its wire polyline (graph coords) and how to address it for removal. */
  private collectEdges(): GraphEdge[] {
    return collectEdges(
      this.activeGraph(),
      (nodeId, socketKey, side) => this.socketCenter(nodeId, socketKey, side),
      (binding) => bindingSinkId(this.activeKind(), binding),
    );
  }

  /** The edge whose polyline passes nearest a graph point within the hit tolerance, if any. */
  private edgeNearPoint(point: GraphPoint): GraphEdge | undefined {
    return edgeNearPoint(this.collectEdges(), point, WIRE_HIT_TOLERANCE / this.viewport.scale);
  }

  private onNodePointerDown(event: PointerEvent, id: string): void {
    if (event.button !== 0) {
      return;
    }
    event.stopPropagation();

    if (event.shiftKey) {
      if (this.selected.has(id)) {
        this.selected.delete(id);
      } else {
        this.selected.add(id);
      }
    } else if (!this.selected.has(id)) {
      this.selected.clear();
      this.selected.add(id);
    }
    this.refreshSelection();

    // Drag the whole current selection together (it always contains this node, unless a
    // shift-click just removed it - then there is nothing to drag from here).
    const graph = this.activeGraph();
    const movers: {
      readonly id: string;
      readonly view: { setPosition(x: number, y: number): void };
      readonly origin: GraphPosition;
    }[] = [];
    for (const selectedId of this.selected) {
      const view = this.nodeViews.get(selectedId) ?? this.routeViews.get(selectedId);
      const node = graph.nodes[selectedId];
      if (view !== undefined && node !== undefined) {
        movers.push({ id: selectedId, view, origin: node.position });
      }
    }
    // Comments selected alongside the nodes (e.g. via a marquee) ride along with the group so
    // the whole selection moves as one; each comment carries only itself here - its "drag my
    // contents" behavior is exclusive to grabbing a comment by its own header.
    const commentMovers: {
      readonly id: string;
      readonly view: { setPosition(x: number, y: number): void };
      readonly origin: GraphPosition;
    }[] = [];
    for (const commentId of this.selectedComments) {
      const view = this.commentViews.get(commentId);
      const comment = graph.comments.find((candidate) => candidate.id === commentId);
      if (view !== undefined && comment !== undefined) {
        commentMovers.push({ id: commentId, view, origin: comment.position });
      }
    }
    if (movers.length === 0 && commentMovers.length === 0) {
      return;
    }

    const startX = event.clientX;
    const startY = event.clientY;
    let moved = false;
    let deltaX = 0;
    let deltaY = 0;
    // threshold 0: the group nudges on every move (grid-snapping makes a sub-cell wobble a no-op),
    // while `moved` gates the commit so a plain click does not write a zero move to history.
    beginPointerDrag(this.root, event, {
      capture: false,
      onMove: (move) => {
        const scale = this.viewport.scale;
        // Snap the shared offset (not each node) so the group keeps its relative layout while
        // every node - already grid-aligned - lands back on the grid.
        deltaX = snapToGrid((move.clientX - startX) / scale);
        deltaY = snapToGrid((move.clientY - startY) / scale);
        if (
          Math.abs(move.clientX - startX) > DRAG_THRESHOLD ||
          Math.abs(move.clientY - startY) > DRAG_THRESHOLD
        ) {
          moved = true;
        }
        for (const mover of movers) {
          mover.view.setPosition(mover.origin.x + deltaX, mover.origin.y + deltaY);
        }
        for (const mover of commentMovers) {
          mover.view.setPosition(mover.origin.x + deltaX, mover.origin.y + deltaY);
        }
        this.redrawWires();
      },
      onEnd: () => {
        if (!moved || (deltaX === 0 && deltaY === 0)) {
          return;
        }
        const nodeMoves = movers.map((mover) => ({
          nodeId: mover.id,
          position: { x: mover.origin.x + deltaX, y: mover.origin.y + deltaY },
        }));
        // With comments in the selection, commit both in one history step; otherwise the
        // node-only path keeps its lighter command.
        if (commentMovers.length > 0) {
          moveCommentGroup(
            this.store,
            this.activeSlot(),
            commentMovers.map((mover) => ({
              id: mover.id,
              position: { x: mover.origin.x + deltaX, y: mover.origin.y + deltaY },
            })),
            nodeMoves,
          );
        } else {
          moveNodes(this.store, this.activeSlot(), nodeMoves);
        }
      },
    });
  }

  /**
   * The graph's editing shortcuts, as a keymap the router applies while the graph is the active
   * panel. The editable-target guard and `event.code` (physical-key) matching live in the router
   * / keymap layer, so a shortcut fires the same on a non-Latin layout (the physical `C` key
   * copies whatever letter that key produces) and never hijacks a field being typed into.
   */
  private keymap(): Keymap {
    return [
      { code: "KeyC", modifier: true, run: () => this.copySelection(), preventDefault: false },
      { code: "KeyV", modifier: true, run: () => this.pasteClipboard() },
      { code: "Delete", run: () => this.deleteSelected() },
      { code: "Backspace", run: () => this.deleteSelected() },
      { code: "KeyX", run: () => this.deleteSelected() },
      {
        code: "KeyA",
        run: (): void => {
          const at = this.pointerScreenPoint();
          this.openAddMenu(at.x, at.y);
        },
      },
      // Only way to create a comment.
      { code: "KeyC", run: () => this.commentGestures.create(this.pointerGraphPoint()) },
      { code: "KeyF", run: () => this.frameGraph() },
      { code: "KeyI", run: () => this.keyframeSelection() },
    ];
  }

  /**
   * Bakes a keyframe at the current playhead for every selected `timeline-value` node, snapshotting
   * that node's inline `value` under its parameter name on the active emitter's track. Nodes that
   * aren't Timeline Values (or whose params are malformed) are skipped; with none selected it is a
   * no-op. The value is only *authored* here - driving it at the playhead is a later slice.
   */
  private keyframeSelection(): void {
    const owner = selectActiveGraphOwner(this.store);
    const entity = owner.kind === "vfxMesh" ? vfxMeshEntity(owner.id) : emitterEntity(owner.id);
    const graph = this.activeGraph();
    const time = this.transport.getTime();
    for (const id of this.selected) {
      const node = graph.nodes[id];
      if (node?.type !== "timeline-value") {
        continue;
      }
      const name = node.parameters["name"];
      const value = node.parameters["value"];
      if (typeof name === "string" && isKeyframeValue(value)) {
        setKeyframe(this.store, entity, name, time, value);
      }
    }
  }

  /**
   * Deletes the current selection: nodes and comments are removed outright, but a **route**
   * is *dissolved* - its wire is preserved by reconnecting through it (`x`/Delete both do this,
   * so breaking a knot never silently orphans the wire it was tidying).
   */
  private deleteSelected(): void {
    if (this.selected.size === 0 && this.selectedComments.size === 0) {
      return;
    }
    const graph = this.activeGraph();
    for (const id of this.selected) {
      if (graph.nodes[id]?.type === ROUTE_TYPE) {
        dissolveRoute(this.store, this.activeSlot(), id);
      } else {
        removeNode(this.store, this.activeSlot(), id);
      }
    }
    for (const id of this.selectedComments) {
      removeComment(this.store, this.activeSlot(), id);
    }
    this.selected.clear();
    this.selectedComments.clear();
  }

  /**
   * Copies the selected nodes/routes, the connections wholly *inside* that set (both endpoints
   * selected - edges leaving the selection are excluded), and any selected comments, into the
   * in-memory clipboard. Sinks are singletons and never copied.
   */
  private copySelection(): void {
    const graph = this.activeGraph();
    const nodes = [...this.selected]
      .map((id) => graph.nodes[id])
      .filter((node): node is GraphNode => node !== undefined && !isSink(node));
    const nodeIds = new Set(nodes.map((node) => node.id));
    const connections = graph.connections.filter(
      (connection) => nodeIds.has(connection.from.nodeId) && nodeIds.has(connection.to.nodeId),
    );
    const comments = graph.comments.filter((comment) => this.selectedComments.has(comment.id));
    if (nodes.length === 0 && comments.length === 0) {
      return;
    }
    // Record the group's AABB centre now (needs the live view sizes) so a paste can drop that
    // centre under the cursor.
    const rectangle = this.boundsOf(
      nodes.map((node) => node.id),
      comments.map((comment) => comment.id),
    );
    const center: GraphPoint = rectangle
      ? { x: (rectangle.minX + rectangle.maxX) / 2, y: (rectangle.minY + rectangle.maxY) / 2 }
      : { x: 0, y: 0 };
    this.clipboard = {
      slot: this.activeSlot(),
      center,
      nodes: structuredClone(nodes),
      connections: structuredClone(connections),
      comments: structuredClone(comments),
    };
  }

  /**
   * Pastes the clipboard as fresh nodes/comments with new ids (a structural clone, not a second
   * reference), positioned so the group's AABB centre lands under the cursor, and selects the
   * paste. Only pastes into a graph of the kind it was copied from - behavior and render have
   * disjoint node types, while a render, a trail and a ribbon graph share theirs.
   */
  private pasteClipboard(): void {
    if (
      this.clipboard === undefined ||
      (this.clipboard.slot === "behaviorGraph") !== (this.activeSlot() === "behaviorGraph")
    ) {
      return;
    }
    // Shift the whole fragment so its group centre sits at the cursor (grid-snapped).
    const cursor = this.pointerGraphPoint();
    const offset: GraphPosition = {
      x: snapToGrid(cursor.x - this.clipboard.center.x),
      y: snapToGrid(cursor.y - this.clipboard.center.y),
    };
    const { nodeIds, commentIds } = pasteFragment(
      this.store,
      this.activeSlot(),
      this.clipboard,
      offset,
    );
    this.selected.clear();
    this.selectedComments.clear();
    for (const id of nodeIds) {
      this.selected.add(id);
    }
    for (const id of commentIds) {
      this.selectedComments.add(id);
    }
    this.refreshSelection();
  }

  /** A socket dot's center in graph coordinates, measured from its live DOM box. */
  private socketCenter(
    nodeId: string,
    socketKey: string,
    side: "input" | "output",
  ): GraphPoint | undefined {
    const dot =
      this.nodeViews.get(nodeId)?.socketDot(side, socketKey) ??
      this.routeViews.get(nodeId)?.socketDot(side, socketKey);
    if (dot === undefined) {
      return undefined;
    }
    const rectangle = dot.getBoundingClientRect();
    return this.graphPoint(
      rectangle.left + rectangle.width / 2,
      rectangle.top + rectangle.height / 2,
    );
  }

  private graphPoint(clientX: number, clientY: number): GraphPoint {
    return this.viewport.screenToGraph(clientX, clientY, this.root.getBoundingClientRect());
  }

  private pointerScreenPoint(): { x: number; y: number } {
    const bounds = this.root.getBoundingClientRect();
    return (
      this.lastPointer ?? {
        x: bounds.left + bounds.width / 2,
        y: bounds.top + bounds.height / 2,
      }
    );
  }

  private pointerGraphPoint(): GraphPoint {
    const client = this.pointerScreenPoint();
    return this.viewport.screenToGraph(client.x, client.y, this.root.getBoundingClientRect());
  }

  /**
   * Frames the graph (the "f" hotkey): fits the current selection when there is one, otherwise
   * the whole graph, centred and zoomed as large as fits. A no-op if there is nothing to frame.
   */
  private frameGraph(): void {
    const graph = this.activeGraph();
    const rectangle =
      this.selected.size > 0 || this.selectedComments.size > 0
        ? this.boundsOf([...this.selected], [...this.selectedComments])
        : this.boundsOf(
            Object.keys(graph.nodes),
            graph.comments.map((comment) => comment.id),
          );
    if (rectangle === undefined) {
      return;
    }
    this.viewport.frameRect(rectangle, this.root.getBoundingClientRect());
    this.redrawWires();
  }

  /** The AABB (graph coords) enclosing the given nodes/routes and comments, or `undefined`. */
  private boundsOf(
    nodeIds: readonly string[],
    commentIds: readonly string[],
  ): GraphRect | undefined {
    const graph = this.activeGraph();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const id of nodeIds) {
      const node = graph.nodes[id];
      const view = this.nodeViews.get(id) ?? this.routeViews.get(id);
      if (node === undefined || view === undefined) {
        continue;
      }
      minX = Math.min(minX, node.position.x);
      minY = Math.min(minY, node.position.y);
      maxX = Math.max(maxX, node.position.x + view.element.offsetWidth);
      maxY = Math.max(maxY, node.position.y + view.element.offsetHeight);
    }
    const comments = graph.comments;
    for (const id of commentIds) {
      const comment = comments.find((candidate) => candidate.id === id);
      if (comment === undefined) {
        continue;
      }
      minX = Math.min(minX, comment.position.x);
      minY = Math.min(minY, comment.position.y);
      maxX = Math.max(maxX, comment.position.x + comment.size.width);
      maxY = Math.max(maxY, comment.position.y + comment.size.height);
    }
    return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : undefined;
  }

  /** Rebuilds the wire layer from the graph's connections, bindings, and the pending drag. */
  private redrawWires(): void {
    this.wireRenderer.redraw(this.activeKind(), this.activeGraph(), this.wireGesture.pending);
  }
}
