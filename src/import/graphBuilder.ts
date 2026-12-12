/**
 * Builds an editor graph node by node for an imported effect, and lays it out: the nodes of each
 * section (one source module) in a band of their own under a comment naming it, wired right to
 * left toward the sinks.
 */

import type {
  AttributeTypeName,
  EditorGraph,
  GraphComment,
  GraphConnection,
  GraphNode,
  GraphOutputBinding,
} from "../domain/graphModel";
import { defaultParametersFor, type GraphKind, metaFor } from "../domain/nodePalette";

/** An output socket of a node. */
export interface SocketRef {
  readonly node: string;
  readonly socket: string;
}

/** What an input takes: an output to wire to it, or a value it holds inline. */
export type InputValue = SocketRef | number | boolean | string | readonly number[];

/** Hands out the ids of nodes, connections and comments, unique across the whole project. */
export type IdSource = (prefix: string) => string;

/**
 * Hands out the salts of an emitter's per-particle randoms, shared by its graphs, so no two of
 * them read the same random. A `key` gets the same salt each time, so two graphs drawing one
 * particle read the same random by it.
 */
export type SaltSource = (key?: string) => number;

/** A sink node: its id, type and parameters, placed by the layout to the right of the graph. */
export interface SinkNode {
  readonly id: string;
  readonly type: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

const GRID = 24;
/** The horizontal step between columns, the widest card and the room its wires need. */
const COLUMN_WIDTH = 18 * GRID;
const CARD_HEADER = 2 * GRID;
const CARD_ROW = GRID + 4;
const CARD_GAP = GRID;
/** The room above a band for its comment's title. */
const COMMENT_HEADER = 2 * GRID;
const BAND_GAP = 2 * GRID;

interface PlacedNode {
  readonly id: string;
  readonly type: string;
  readonly parameters: Record<string, unknown>;
  readonly section: number;
}

export class GraphBuilder {
  private readonly nodes: PlacedNode[] = [];
  private readonly connections: GraphConnection[] = [];
  private readonly bindings: GraphOutputBinding[] = [];
  private readonly attributes: { name: string; type: AttributeTypeName }[] = [];
  private readonly sections: string[] = [];

  constructor(
    private readonly kind: GraphKind,
    private readonly nextId: IdSource,
    private readonly nextSalt: SaltSource,
  ) {}

  /**
   * A random in `[min, max]` that stays the same over a particle's life, the same one in every
   * graph of the emitter for one `key`.
   */
  public random(min: number, max: number, key?: string): SocketRef {
    return this.value("hash", { min, max, salt: this.nextSalt(key) }, { type: "float" });
  }

  /** Starts the section `title`. The nodes added from here on are laid out under it. */
  public section(title: string): void {
    this.sections.push(title);
  }

  /**
   * Adds a node of `type`, its parameters at their defaults overridden by `parameters`, each of
   * `inputs` wired or held inline. Returns its id.
   */
  public add(
    type: string,
    inputs: Readonly<Record<string, InputValue>> = {},
    parameters: Readonly<Record<string, unknown>> = {},
  ): string {
    const metadata = metaFor(this.kind, type);
    if (metadata === undefined) {
      throw new Error(`GraphBuilder: no node type "${type}" in a ${this.kind} graph`);
    }
    const id = this.nextId("node");
    const bag: Record<string, unknown> = { ...defaultParametersFor(metadata), ...parameters };
    for (const [key, value] of Object.entries(inputs)) {
      if (isSocket(value)) {
        this.connect(value, id, key);
      } else {
        bag[key] = value;
      }
    }
    this.nodes.push({ id, type, parameters: bag, section: Math.max(0, this.sections.length - 1) });
    return id;
  }

  /** Adds a node of `type` as {@link add} does and returns its output `socket`. */
  public value(
    type: string,
    inputs: Readonly<Record<string, InputValue>> = {},
    parameters: Readonly<Record<string, unknown>> = {},
    socket = "out",
  ): SocketRef {
    return { node: this.add(type, inputs, parameters), socket };
  }

  public connect(from: SocketRef, toNode: string, toSocket: string): void {
    this.connections.push({
      id: this.nextId("conn"),
      from: { nodeId: from.node, socketKey: from.socket },
      to: { nodeId: toNode, socketKey: toSocket },
    });
  }

  /** Binds `from` to the sink slot `slot`, in `phase` for a behavior graph. */
  public bind(slot: string, from: SocketRef, phase?: "spawn" | "update"): void {
    this.bindings.push({
      slot,
      from: { nodeId: from.node, socketKey: from.socket },
      ...(phase === undefined ? {} : { phase }),
    });
  }

  public attribute(name: string, type: AttributeTypeName): void {
    if (!this.attributes.some((attribute) => attribute.name === name)) {
      this.attributes.push({ name, type });
    }
  }

  /** The graph, laid out, with `sinks` in a column to the right of it. */
  public build(sinks: readonly SinkNode[]): EditorGraph {
    const consumers = new Map<string, string[]>();
    for (const connection of this.connections) {
      const list = consumers.get(connection.from.nodeId) ?? [];
      list.push(connection.to.nodeId);
      consumers.set(connection.from.nodeId, list);
    }
    const sectionOf = new Map(this.nodes.map((node) => [node.id, node.section]));
    const depths = new Map<string, number>();
    const depthOf = (id: string): number => {
      const known = depths.get(id);
      if (known !== undefined) {
        return known;
      }
      depths.set(id, 0);
      const inSection = (consumers.get(id) ?? []).filter(
        (consumer) => sectionOf.get(consumer) === sectionOf.get(id),
      );
      const depth = inSection.length === 0 ? 0 : 1 + Math.max(...inSection.map(depthOf));
      depths.set(id, depth);
      return depth;
    };

    const positioned: GraphNode[] = [];
    const comments: GraphComment[] = [];
    const sectionCount = Math.max(1, this.sections.length);
    let deepest = 0;
    for (const node of this.nodes) {
      deepest = Math.max(deepest, depthOf(node.id));
    }
    const right = (deepest + 1) * COLUMN_WIDTH;
    let top = COMMENT_HEADER;
    for (let section = 0; section < sectionCount; section += 1) {
      const members = this.nodes.filter((node) => node.section === section);
      if (members.length === 0) {
        continue;
      }
      const columnHeights = new Map<number, number>();
      let bandHeight = 0;
      let leftmost = right;
      for (const node of members) {
        const depth = depthOf(node.id);
        const y = top + (columnHeights.get(depth) ?? 0);
        const height = this.cardHeight(node);
        columnHeights.set(depth, (columnHeights.get(depth) ?? 0) + height + CARD_GAP);
        bandHeight = Math.max(bandHeight, (columnHeights.get(depth) ?? 0) - CARD_GAP);
        const x = right - (depth + 1) * COLUMN_WIDTH;
        leftmost = Math.min(leftmost, x);
        positioned.push({
          id: node.id,
          type: node.type,
          parameters: node.parameters,
          position: { x, y },
        });
      }
      const title = this.sections[section];
      if (title !== undefined) {
        comments.push({
          id: this.nextId("comment"),
          text: title,
          position: { x: leftmost - GRID, y: top - COMMENT_HEADER },
          size: {
            width: right - leftmost - GRID,
            height: bandHeight + COMMENT_HEADER + GRID,
          },
        });
      }
      top += bandHeight + COMMENT_HEADER + BAND_GAP;
    }
    let sinkTop = 0;
    for (const sink of sinks) {
      positioned.push({ ...sink, position: { x: right + GRID, y: sinkTop } });
      sinkTop += 12 * GRID;
    }
    return {
      nodes: Object.fromEntries(positioned.map((node) => [node.id, node])),
      connections: this.connections,
      outputBindings: this.bindings,
      attributes: this.attributes,
      comments,
    };
  }

  /** A card's height estimated from its rows: sockets side by side, then its parameters. */
  private cardHeight(node: PlacedNode): number {
    const metadata = metaFor(this.kind, node.type);
    if (metadata === undefined) {
      return CARD_HEADER + CARD_ROW;
    }
    const rows =
      Math.max(metadata.inputs.length, metadata.outputs.length) +
      Object.keys(metadata.params).length;
    return CARD_HEADER + rows * CARD_ROW;
  }
}

/** The width of a notes comment, and the characters a line of its text holds. */
const NOTES_WIDTH = 40 * GRID;
const NOTES_LINE_CHARACTERS = 100;
const NOTES_LINE_HEIGHT = GRID;

/**
 * `graph` with `lines` listed in a comment `id` above everything else in it, or `graph` as it is
 * for no lines.
 */
export function withNotes(graph: EditorGraph, id: string, lines: readonly string[]): EditorGraph {
  if (lines.length === 0) {
    return graph;
  }
  const text = ["Import notes:", ...lines.map((line) => `- ${line}`)].join("\n");
  const rows = text
    .split("\n")
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / NOTES_LINE_CHARACTERS)), 0);
  const height = rows * NOTES_LINE_HEIGHT + COMMENT_HEADER;
  const tops = [
    ...Object.values(graph.nodes).map((node) => node.position.y),
    ...graph.comments.map((comment) => comment.position.y),
  ];
  const lefts = [
    ...Object.values(graph.nodes).map((node) => node.position.x),
    ...graph.comments.map((comment) => comment.position.x),
  ];
  const top = tops.length === 0 ? 0 : Math.min(...tops);
  const left = lefts.length === 0 ? 0 : Math.min(...lefts);
  return {
    ...graph,
    comments: [
      ...graph.comments,
      {
        id,
        text,
        position: { x: left, y: top - height - BAND_GAP },
        size: { width: NOTES_WIDTH, height },
      },
    ],
  };
}

/** The output `socket` of `node`. */
export function socket(node: string, name = "out"): SocketRef {
  return { node, socket: name };
}

function isSocket(value: InputValue): value is SocketRef {
  return typeof value === "object" && !Array.isArray(value);
}
