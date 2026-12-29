import type { FXSocketType } from "./FXValueType";

/**
 * A plain identifier: what a socket key and the name of a target's input or buffer must be. A key
 * is spliced into space-joined map keys, and a name verbatim into generated source, where anything
 * else only blows up in the backend's own compiler.
 */
export const FX_IDENTIFIER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Static declaration of a single port on a node, exposed via {@link FXGraphNode.inputs}/`outputs`. */
export interface FXSocketDescriptor {
  readonly key: string;
  /** Concrete GLSL type, or the node's generic `T` (resolved per instance by {@link resolveGenerics}). */
  readonly type: FXSocketType;
  readonly label?: string;
  /** Inputs only: fails validation when unconnected with no {@link defaultValue}. */
  readonly required?: boolean;
  /** Inputs only: kept `unknown` to stay three-independent - the material adapter interprets it. */
  readonly defaultValue?: unknown;
}

/** Identifies one specific socket on one specific node instance in a graph. */
export interface FXSocketRef {
  readonly nodeId: string;
  readonly socketKey: string;
}

/**
 * Joins a socket reference into a stable string key (`"<nodeId> <socketKey>"`). Space-separated:
 * socket keys are identifiers with no whitespace, so the pairing stays injective regardless
 * of what the editor-supplied node id contains.
 */
export function socketRefKey(reference: FXSocketRef): string {
  return `${reference.nodeId} ${reference.socketKey}`;
}
