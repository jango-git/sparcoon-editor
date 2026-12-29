import type { FXGraphNode } from "../FXGraphNode";
import type { FXSocketDescriptor } from "../socket/FXSocket";

/**
 * The sockets of a list by key, the first of each key. Memoized by the list itself, which is never
 * edited in place: a node whose sockets change gives another list.
 */
const SOCKETS_BY_KEY = new WeakMap<
  readonly FXSocketDescriptor[],
  ReadonlyMap<string, FXSocketDescriptor>
>();

function socketOf(
  sockets: readonly FXSocketDescriptor[],
  key: string,
): FXSocketDescriptor | undefined {
  let byKey = SOCKETS_BY_KEY.get(sockets);
  if (byKey === undefined) {
    byKey = new Map([...sockets].reverse().map((socket) => [socket.key, socket]));
    SOCKETS_BY_KEY.set(sockets, byKey);
  }
  return byKey.get(key);
}

/** The input socket of `node` with the given key, or `undefined`. O(1) after first call. */
export function inputSocket(node: FXGraphNode, key: string): FXSocketDescriptor | undefined {
  return socketOf(node.inputs, key);
}

/** The output socket of `node` with the given key, or `undefined`. O(1) after first call. */
export function outputSocket(node: FXGraphNode, key: string): FXSocketDescriptor | undefined {
  return socketOf(node.outputs, key);
}
