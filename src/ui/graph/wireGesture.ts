/**
 * Dragging a wire between two sockets: what the drag starts from, which sockets it may drop on and
 * the edge it authors.
 */

import { findIncomingEdge } from "../../domain/graphEdges";
import type { EditorGraph } from "../../domain/graphModel";
import type { GraphKind, RenderHost } from "../../domain/nodePalette";
import { metaForNode, ROUTE_TYPE } from "../../domain/nodePalette";
import {
  connectSockets,
  disconnectInput,
  type GraphSlot,
  removeEdgesFromOutput,
} from "../../model/commands";
import type { Store } from "../../model/store";
import { beginPointerDrag } from "../primitives/drag";
import type { GraphPoint } from "./graphViewport";
import type { SocketRef } from "./nodeView";
import { acceptedGenericTypesForMeta, type AcceptedTypes, socketsCompatible } from "./socketCompat";
import { resolveSocketCarriedType } from "./typeResolution";
import type { PendingWire } from "./wireRenderer";

export interface WireGestureContext {
  readonly store: Store;
  readonly root: HTMLElement;
  readonly activeSlot: () => GraphSlot;
  readonly activeKind: () => GraphKind;
  readonly activeGraph: () => EditorGraph;
  readonly activeRenderHost: () => RenderHost;
  readonly graphPoint: (clientX: number, clientY: number) => GraphPoint;
  readonly socketCenter: (
    nodeId: string,
    socketKey: string,
    side: "input" | "output",
  ) => GraphPoint | undefined;
  readonly redrawWires: () => void;
  /** Offers the nodes `output` can feed, at a screen point. */
  readonly openAddMenuFromOutput: (output: SocketRef, clientX: number, clientY: number) => void;
}

export class WireGesture {
  private pendingWire: PendingWire | undefined;

  constructor(private readonly context: WireGestureContext) {}

  /** The wire being dragged: a fixed `anchor` socket and the cursor in graph coordinates. */
  public get pending(): PendingWire | undefined {
    return this.pendingWire;
  }

  /** Drops the wire left hanging while the add-node menu was open. */
  public release(): void {
    this.pendingWire = undefined;
    this.context.redrawWires();
  }

  /**
   * Starts a wire drag from a socket dot. A connected input detaches its edge and drags from the
   * source output. Dropping an output drag on empty space opens the add-node menu.
   */
  public onSocketPointerDown(event: PointerEvent, socket: SocketRef): void {
    if (event.button !== 0) {
      return;
    }
    event.stopPropagation();

    // Alt+Click on a pin breaks its link(s) outright (Unreal-style), no drag: an input drops
    // its single incoming edge; an output drops every edge leaving it.
    if (event.altKey) {
      this.breakSocketEdges(socket);
      return;
    }

    let anchor = socket;
    if (socket.side === "input") {
      const incoming = findIncomingEdge(this.context.activeGraph(), socket);
      if (incoming !== undefined) {
        disconnectInput(this.context.store, this.context.activeSlot(), socket);
        const type =
          resolveSocketCarriedType(
            this.context.activeKind(),
            this.context.activeGraph(),
            incoming.from.nodeId,
            incoming.from.socketKey,
            "output",
          ) ?? "T";
        anchor = {
          nodeId: incoming.from.nodeId,
          socketKey: incoming.from.socketKey,
          side: "output",
          type,
        };
      }
    } else {
      // Output drag: the dot may advertise "T" (a route, or a still-unresolved generic) but the
      // drop check needs the type that actually flows, so resolve the anchor's carried type first.
      const carried = resolveSocketCarriedType(
        this.context.activeKind(),
        this.context.activeGraph(),
        socket.nodeId,
        socket.socketKey,
        "output",
      );
      if (carried !== undefined) {
        anchor = { ...socket, type: carried };
      }
    }

    const start = this.context.socketCenter(anchor.nodeId, anchor.socketKey, anchor.side);
    this.pendingWire = { anchor, cursor: start ?? { x: 0, y: 0 } };
    this.context.redrawWires();

    beginPointerDrag(this.context.root, event, {
      capture: false,
      onMove: (move) => {
        this.pendingWire = { anchor, cursor: this.context.graphPoint(move.clientX, move.clientY) };
        this.context.redrawWires();
      },
      onEnd: (up) => {
        const target = this.socketAtPoint(up.clientX, up.clientY);
        if (target !== undefined && this.canWire(anchor, target)) {
          this.pendingWire = undefined;
          const output = anchor.side === "output" ? anchor : target;
          const input = anchor.side === "output" ? target : anchor;
          connectSockets(this.context.store, this.context.activeSlot(), output, input);
        } else if (target === undefined && anchor.side === "output") {
          // Dropped in empty space from an output: offer only nodes that accept this type on an
          // input, and (on pick) spawn one already wired from this output into that input. Keep the
          // ghost wire pinned at the drop point while the menu is open - it reads as "suspended,
          // awaiting a node"; the menu calls {@link release} when it closes either way.
          this.pendingWire = { anchor, cursor: this.context.graphPoint(up.clientX, up.clientY) };
          this.context.redrawWires();
          this.context.openAddMenuFromOutput(anchor, up.clientX, up.clientY);
        } else {
          this.pendingWire = undefined;
          this.context.redrawWires();
        }
      },
    });
  }

  /**
   * The types a placed node's generic (`"T"`) input accepts: `"any"` for a route (it forwards
   * whatever it is fed), else the family/constraint set from its metadata. `undefined` when the
   * node/socket is not generic.
   */
  private acceptedGenericTypes(nodeId: string): AcceptedTypes | undefined {
    const graph = this.context.activeGraph();
    const node = graph.nodes[nodeId];
    if (node === undefined) {
      return undefined;
    }
    if (node.type === ROUTE_TYPE) {
      return "any";
    }
    const metadata = metaForNode(
      this.context.activeKind(),
      node,
      graph.attributes,
      this.context.activeRenderHost(),
    );
    return metadata === undefined ? undefined : acceptedGenericTypesForMeta(metadata);
  }

  /**
   * Whether the dragged `anchor` and the drop `target` may be wired, honouring the INPUT socket's
   * generic constraint (a `float` cannot feed a vector-only `split`, a `vec3` cannot feed a
   * matrix-only op) - so the editor gate matches the engine's `resolveGenerics`.
   */
  private canWire(anchor: SocketRef, target: SocketRef): boolean {
    if (anchor.side === target.side || anchor.nodeId === target.nodeId) {
      return false;
    }
    const input = anchor.side === "input" ? anchor : target;
    const accepted = input.type === "T" ? this.acceptedGenericTypes(input.nodeId) : undefined;
    return socketsCompatible(anchor, target, accepted);
  }

  /** Breaks the link(s) on a pin: an input's single incoming edge, or all of an output's. */
  private breakSocketEdges(socket: SocketRef): void {
    if (socket.side === "output") {
      removeEdgesFromOutput(
        this.context.store,
        this.context.activeSlot(),
        socket.nodeId,
        socket.socketKey,
      );
      return;
    }
    disconnectInput(this.context.store, this.context.activeSlot(), socket);
  }

  /** The socket at a screen point, or `undefined`. The dot's enlarged `::before` pseudo makes
   *  it a generous (row-height) hit target while the visible dot stays small. */
  private socketAtPoint(clientX: number, clientY: number): SocketRef | undefined {
    const element = document.elementFromPoint(clientX, clientY);
    const dot = element instanceof Element ? element.closest(".socket__dot") : undefined;
    if (!(dot instanceof HTMLElement)) {
      return undefined;
    }
    const { node, socket, side, type } = dot.dataset;
    if (node === undefined || socket === undefined || type === undefined) {
      return undefined;
    }
    if (side !== "input" && side !== "output") {
      return undefined;
    }
    return { nodeId: node, socketKey: socket, side, type };
  }
}
