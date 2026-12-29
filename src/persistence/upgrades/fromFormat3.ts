/**
 * Format 3 -> 4: a `random-depth-point` draws one point, and the spawn sink's `tries` draw the
 * birth again while its Kill rejects it.
 *
 * - The node's `tries` go to the sink of a graph whose Kill reads the node's `missed`. A `missed`
 *   that nothing read is joined to the Kill, since the node no longer tries on its own.
 * - Its `normalFilter`, `direction` and `angle` become nodes: the normal's dot product with the
 *   direction, compared with the cosine of the angle and joined to `missed`. A wired direction is
 *   divided by its length, a zero one by 1.
 * - The randoms that can take a seed and that the Kill reads are drawn once per birth as before: one
 *   seeded by default is seeded from the particle's id, which no try changes, and a `random` the
 *   update does not read becomes a `hash` of it. The other random nodes follow the tries.
 *
 * The body is untrusted: what is not shaped as format 3 is passed through for the load to defend.
 */

import type {
  GraphConnection,
  GraphNode,
  GraphOutputBinding,
  GraphPosition,
  GraphSocketReference,
} from "../../domain/graphModel";
import { SPAWN_SINK_ID } from "../../domain/sinkIdentity";
import { asFiniteNumber, isRecord } from "../../util/guards";
import type { ProjectUpgrade } from "../projectEnvelope";

const DEPTH_POINT_TYPE = "random-depth-point";
const KILL_SLOT = "kill";

/** The parameters and inputs the node had in format 3 only, with their defaults. */
const NORMAL_FILTER = "normalFilter";
const TRIES = "tries";
const DIRECTION = "direction";
const ANGLE = "angle";
const REMOVED_KEYS: ReadonlySet<string> = new Set([NORMAL_FILTER, TRIES, DIRECTION, ANGLE]);
const TRIES_OPTIONS = [1, 2, 4, 8] as const;
const DEFAULT_TRIES = 4;
const DEFAULT_DIRECTION: readonly number[] = [0, 1, 0];
const DEFAULT_ANGLE = 45;

/** The nodes whose unwired `seed` follows the tries of a birth. */
const SEEDED_TYPES: ReadonlySet<string> = new Set([
  "hash",
  "random-mesh-point",
  "random-scene-mesh-point",
  "random-skinned-mesh-point",
]);

/** The salt of the first `hash` standing for a `random`, away from the ones typed in by hand. */
const FIRST_REPLACED_SALT = 1000;

/** How far under the depth point its filter's nodes are laid out, and how far apart. */
const LAYOUT_STEP = { x: 240, y: 240 };

type StoredNode = Pick<GraphNode, "type" | "parameters" | "position">;

function isSocketReference(value: unknown): value is GraphSocketReference {
  return (
    isRecord(value) && typeof value["nodeId"] === "string" && typeof value["socketKey"] === "string"
  );
}

function isSame(first: GraphSocketReference, second: GraphSocketReference): boolean {
  return first.nodeId === second.nodeId && first.socketKey === second.socketKey;
}

function isConnection(entry: unknown): entry is GraphConnection {
  return isRecord(entry) && isSocketReference(entry["from"]) && isSocketReference(entry["to"]);
}

function isOutputBinding(entry: unknown): entry is GraphOutputBinding {
  return isRecord(entry) && isSocketReference(entry["from"]);
}

function isSpawnKill({ slot, phase }: GraphOutputBinding): boolean {
  return slot === KILL_SLOT && phase === "spawn";
}

/** The entries of a stored list that `isReadable` understands, and the rest. */
function readList<T>(
  list: unknown,
  isReadable: (entry: unknown) => entry is T,
): { readonly read: T[]; readonly unread: readonly unknown[] } {
  const entries: readonly unknown[] = Array.isArray(list) ? list : [];
  return {
    read: entries.filter(isReadable),
    unread: entries.filter((entry) => !isReadable(entry)),
  };
}

/** A stored behavior graph being rewritten. Entries it does not understand stay as they are. */
class StoredGraph {
  private readonly nodes: Record<string, unknown>;
  private connections: GraphConnection[];
  private outputBindings: GraphOutputBinding[];
  private readonly unread: {
    readonly connections: readonly unknown[];
    readonly outputBindings: readonly unknown[];
  };
  private lastNumber: number;

  constructor(private readonly raw: Readonly<Record<string, unknown>>) {
    const connections = readList(raw["connections"], isConnection);
    const outputBindings = readList(raw["outputBindings"], isOutputBinding);
    this.nodes = isRecord(raw["nodes"]) ? { ...raw["nodes"] } : {};
    this.connections = connections.read;
    this.outputBindings = outputBindings.read;
    this.unread = { connections: connections.unread, outputBindings: outputBindings.unread };
    const identifiers = [...Object.keys(this.nodes), ...this.connections.map(({ id }) => id)];
    this.lastNumber = identifiers.reduce(
      (last, id) => Math.max(last, Number(/_(\d+)$/.exec(id)?.[1] ?? 0)),
      0,
    );
  }

  public get stored(): unknown {
    return {
      ...this.raw,
      nodes: this.nodes,
      connections: [...this.connections, ...this.unread.connections],
      outputBindings: [...this.outputBindings, ...this.unread.outputBindings],
    };
  }

  public get spawnKill(): GraphSocketReference | undefined {
    return this.outputBindings.find(isSpawnKill)?.from;
  }

  public node(id: string): StoredNode | undefined {
    const node = Object.hasOwn(this.nodes, id) ? this.nodes[id] : undefined;
    if (!isRecord(node) || typeof node["type"] !== "string") {
      return undefined;
    }
    const { x, y } = isRecord(node["position"]) ? node["position"] : {};
    return {
      type: node["type"],
      parameters: isRecord(node["parameters"]) ? node["parameters"] : {},
      position: { x: asFiniteNumber(x, 0), y: asFiniteNumber(y, 0) },
    };
  }

  public nodesOfType(type: string): readonly (readonly [id: string, node: StoredNode])[] {
    return Object.keys(this.nodes).flatMap((id) => {
      const node = this.node(id);
      return node?.type === type ? [[id, node] as const] : [];
    });
  }

  public addNode(
    type: string,
    parameters: Readonly<Record<string, unknown>>,
    position: GraphPosition,
  ): string {
    const id = this.nextId("node");
    this.nodes[id] = { id, type, parameters, position };
    return id;
  }

  public rewrite(id: string, change: Partial<Pick<StoredNode, "type" | "parameters">>): void {
    const node = this.nodes[id];
    if (isRecord(node)) {
      this.nodes[id] = { ...node, ...change };
    }
  }

  public connect(from: GraphSocketReference, to: GraphSocketReference): void {
    this.connections.push({ id: this.nextId("conn"), from, to });
  }

  public sourceOf(input: GraphSocketReference): GraphSocketReference | undefined {
    return this.connections.find(({ to }) => isSame(to, input))?.from;
  }

  /** What feeds `input` past the routes on the way. */
  public originOf(input: GraphSocketReference): GraphSocketReference | undefined {
    const passed = new Set<string>();
    let source = this.sourceOf(input);
    while (source !== undefined && this.node(source.nodeId)?.type === "$route") {
      if (passed.has(source.nodeId)) {
        return undefined;
      }
      passed.add(source.nodeId);
      source = this.sourceOf({ nodeId: source.nodeId, socketKey: "in" });
    }
    return source;
  }

  public disconnect(input: GraphSocketReference): void {
    this.connections = this.connections.filter(({ to }) => !isSame(to, input));
  }

  public isRead(source: GraphSocketReference): boolean {
    return [...this.connections, ...this.outputBindings].some(({ from }) => isSame(from, source));
  }

  /** The output of a new `max` of `first` and `second` at `position`. */
  public maxOf(
    first: GraphSocketReference,
    second: GraphSocketReference,
    position: GraphPosition,
  ): GraphSocketReference {
    const either = this.addNode("binary-op", { op: "max" }, position);
    this.connect(first, { nodeId: either, socketKey: "a" });
    this.connect(second, { nodeId: either, socketKey: "b" });
    return { nodeId: either, socketKey: "out" };
  }

  /** Has the spawn's Kill read `from` alone. */
  public bindSpawnKill(from: GraphSocketReference): void {
    this.outputBindings = [
      ...this.outputBindings.filter((binding) => !isSpawnKill(binding)),
      { slot: KILL_SLOT, from, phase: "spawn" },
    ];
  }

  /** Every output `sources` depend on, themselves included. */
  public upstreamOf(sources: readonly GraphSocketReference[]): readonly GraphSocketReference[] {
    const outputs = [...sources];
    const visited = new Set<string>();
    for (const { nodeId } of outputs) {
      if (!visited.has(nodeId)) {
        visited.add(nodeId);
        outputs.push(
          ...this.connections.filter(({ to }) => to.nodeId === nodeId).map(({ from }) => from),
        );
      }
    }
    return outputs;
  }

  /** The nodes a binding of `phase` depends on. */
  public nodesOfPhase(phase: "spawn" | "update"): ReadonlySet<string> {
    const sources = this.outputBindings
      .filter((binding) => binding.phase === phase)
      .map(({ from }) => from);
    return new Set(this.upstreamOf(sources).map(({ nodeId }) => nodeId));
  }

  /** Makes everything reading `source` but the node of `replacement` read `replacement`. */
  public redirect(source: GraphSocketReference, replacement: GraphSocketReference): void {
    const redirected = <T extends { readonly from: GraphSocketReference }>(entry: T): T =>
      isSame(entry.from, source) ? { ...entry, from: replacement } : entry;
    this.connections = this.connections.map((connection) =>
      connection.to.nodeId === replacement.nodeId ? connection : redirected(connection),
    );
    this.outputBindings = this.outputBindings.map(redirected);
  }

  private nextId(prefix: string): string {
    this.lastNumber += 1;
    return `${prefix}_${this.lastNumber.toString()}`;
  }
}

function triesOf(node: StoredNode): number {
  const stored = String(node.parameters[TRIES]);
  return TRIES_OPTIONS.find((tries) => tries.toString() === stored) ?? DEFAULT_TRIES;
}

/** A stored direction at length 1, zero for a zero one. */
function unitDirection(value: unknown): readonly number[] {
  const stored: readonly unknown[] = Array.isArray(value) ? value : DEFAULT_DIRECTION;
  const direction = DEFAULT_DIRECTION.map((_, axis) => asFiniteNumber(stored[axis], 0));
  const length = Math.hypot(...direction);
  return direction.map((component) => (length === 0 ? 0 : component / length));
}

/** Rebuilds the normal filter of the depth point `id` as nodes joined to its `missed`. */
function writeOutNormalFilter(graph: StoredGraph, id: string, node: StoredNode): void {
  const missed = { nodeId: id, socketKey: "missed" };
  const place = (column: number, row: number): GraphPosition => ({
    x: node.position.x + column * LAYOUT_STEP.x,
    y: node.position.y + row * LAYOUT_STEP.y,
  });

  const direction = graph.sourceOf({ nodeId: id, socketKey: DIRECTION });
  const facing = graph.addNode(
    "dot",
    direction === undefined ? { b: unitDirection(node.parameters[DIRECTION]) } : {},
    place(1, 1),
  );
  if (direction !== undefined) {
    const length = graph.addNode("length", {}, place(-2, 2));
    const divisor = graph.addNode("select", { op: "equal", b: 0, ifTrue: 1 }, place(-1, 2));
    const unit = graph.addNode("binary-op", { op: "divide" }, place(0, 2));
    graph.connect(direction, { nodeId: length, socketKey: "v" });
    graph.connect({ nodeId: length, socketKey: "out" }, { nodeId: divisor, socketKey: "a" });
    graph.connect({ nodeId: length, socketKey: "out" }, { nodeId: divisor, socketKey: "ifFalse" });
    graph.connect(direction, { nodeId: unit, socketKey: "a" });
    graph.connect({ nodeId: divisor, socketKey: "out" }, { nodeId: unit, socketKey: "b" });
    graph.connect({ nodeId: unit, socketKey: "out" }, { nodeId: facing, socketKey: "b" });
  }

  const angle = graph.sourceOf({ nodeId: id, socketKey: ANGLE });
  const degrees = asFiniteNumber(node.parameters[ANGLE], DEFAULT_ANGLE);
  const rejected = graph.addNode(
    "select",
    {
      op: "less",
      ifTrue: 1,
      ifFalse: 0,
      ...(angle === undefined ? { b: Math.cos((degrees * Math.PI) / 180) } : {}),
    },
    place(2, 1),
  );
  if (angle !== undefined) {
    const radians = graph.addNode("binary-op", { op: "multiply", b: Math.PI / 180 }, place(0, 3));
    const cosine = graph.addNode("unary-op", { op: "cos" }, place(1, 3));
    graph.connect(angle, { nodeId: radians, socketKey: "a" });
    graph.connect({ nodeId: radians, socketKey: "out" }, { nodeId: cosine, socketKey: "x" });
    graph.connect({ nodeId: cosine, socketKey: "out" }, { nodeId: rejected, socketKey: "b" });
  }

  const either = graph.maxOf(missed, { nodeId: rejected, socketKey: "out" }, place(3, 1));
  graph.redirect(missed, either);
  graph.connect({ nodeId: id, socketKey: "normal" }, { nodeId: facing, socketKey: "a" });
  graph.connect({ nodeId: facing, socketKey: "out" }, { nodeId: rejected, socketKey: "a" });
}

/** Joins the `missed` of the depth point `id` to the graph's Kill. */
function killMissed(graph: StoredGraph, id: string, node: StoredNode): void {
  const missed = { nodeId: id, socketKey: "missed" };
  const kill = graph.spawnKill;
  graph.bindSpawnKill(
    kill === undefined
      ? missed
      : graph.maxOf(kill, missed, {
          x: node.position.x + 4 * LAYOUT_STEP.x,
          y: node.position.y + LAYOUT_STEP.y,
        }),
  );
}

/** Unwires the particle's id from the seed of the depth point `id`: the id is what an unwired seed
 *  starts from, and no try would change a wired one. */
function dropParticleSeed(graph: StoredGraph, id: string): void {
  const seed = { nodeId: id, socketKey: "seed" };
  const source = graph.originOf(seed);
  if (source?.socketKey === "id" && graph.node(source.nodeId)?.type === "builtin-attribute") {
    graph.disconnect(seed);
  }
}

/** Keeps the seedable randoms the Kill reads, the depth points aside, drawn once per birth. */
function pinToParticle(graph: StoredGraph, kill: GraphSocketReference): void {
  const inUpdate = graph.nodesOfPhase("update");
  const read = new Set(graph.upstreamOf([kill]).map((output) => output.nodeId));
  let salt = FIRST_REPLACED_SALT;
  let particle: string | undefined;
  for (const id of read) {
    const node = graph.node(id);
    const seed = { nodeId: id, socketKey: "seed" };
    if (node === undefined) {
      continue;
    }
    if (node.type === "random" && !inUpdate.has(id)) {
      graph.rewrite(id, { type: "hash", parameters: { ...node.parameters, salt } });
      salt += 1;
    } else if (!SEEDED_TYPES.has(node.type) || graph.sourceOf(seed) !== undefined) {
      continue;
    }
    particle ??= graph.addNode(
      "builtin-attribute",
      {},
      { x: node.position.x - LAYOUT_STEP.x, y: node.position.y },
    );
    graph.connect({ nodeId: particle, socketKey: "id" }, seed);
  }
}

function upgradeBehaviorGraph(raw: unknown): unknown {
  if (!isRecord(raw)) {
    return raw;
  }
  const graph = new StoredGraph(raw);
  const depthPoints = graph.nodesOfType(DEPTH_POINT_TYPE);
  if (depthPoints.length === 0) {
    return raw;
  }

  const born = graph.nodesOfPhase("spawn");
  let tries = 1;
  for (const [id, node] of depthPoints) {
    const missed = { nodeId: id, socketKey: "missed" };
    if (born.has(id) && !graph.isRead(missed)) {
      killMissed(graph, id, node);
    }
    const kill = graph.spawnKill;
    const killsMissed =
      kill !== undefined &&
      graph
        .upstreamOf([kill])
        .some((output) => output.nodeId === id && output.socketKey === "missed");
    if (killsMissed) {
      tries = Math.max(tries, triesOf(node));
      dropParticleSeed(graph, id);
    }
    if (node.parameters[NORMAL_FILTER] === true && graph.isRead(missed)) {
      writeOutNormalFilter(graph, id, node);
    }
    graph.disconnect({ nodeId: id, socketKey: DIRECTION });
    graph.disconnect({ nodeId: id, socketKey: ANGLE });
    graph.rewrite(id, {
      parameters: Object.fromEntries(
        Object.entries(node.parameters).filter(([key]) => !REMOVED_KEYS.has(key)),
      ),
    });
  }

  const sink = graph.node(SPAWN_SINK_ID);
  const kill = graph.spawnKill;
  if (tries > 1 && sink !== undefined && kill !== undefined) {
    pinToParticle(graph, kill);
    graph.rewrite(SPAWN_SINK_ID, { parameters: { ...sink.parameters, tries: tries.toString() } });
  }
  return graph.stored;
}

function upgradeEmitter(emitter: unknown): unknown {
  return isRecord(emitter) && Object.hasOwn(emitter, "behaviorGraph")
    ? { ...emitter, behaviorGraph: upgradeBehaviorGraph(emitter["behaviorGraph"]) }
    : emitter;
}

export const upgradeFromFormat3: ProjectUpgrade = (body) => {
  if (!isRecord(body) || !isRecord(body["scene"])) {
    return body;
  }
  const scene = body["scene"];
  const emitters = scene["emitters"];
  return Array.isArray(emitters)
    ? { ...body, scene: { ...scene, emitters: emitters.map(upgradeEmitter) } }
    : body;
};
