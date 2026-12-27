/**
 * The signals the active emitter's particles raise, declared on its update sink: each a
 * `signal:<name>` slot, and a particle event its reactions can fire on.
 */

import { sameParticleEvent } from "../../domain/particleEvents";
import { UPDATE_SINK_ID } from "../../domain/sinkIdentity";
import {
  graphSignals,
  isValidSignalName,
  signalSlot,
  UPDATE_SIGNALS_PARAM,
} from "../../domain/sinkMeta";
import { resolveGraphOwner, type SourceState } from "../editorState";
import type { Store } from "../store";
import { activeGraph, activeOwnerHasBehaviorGraph, withGraph } from "./graphAccess.Internal";

/** Declares the signal `name` on the active emitter. Returns `false` for an invalid or taken name. */
export function addSignal(store: Store, name: string): boolean {
  const trimmed = name.trim();
  const source = store.getSource();
  if (!activeOwnerHasBehaviorGraph(source) || !isValidSignalName(trimmed)) {
    return false;
  }
  const signals = graphSignals(activeGraph(source, "behaviorGraph"));
  if (signals.includes(trimmed)) {
    return false;
  }
  store.commit(withSignals(source, [...signals, trimmed]), "structural");
  return true;
}

/**
 * Removes the signal `name` of the active emitter and the wire raising it. A reaction on it stays,
 * reported as firing on a signal its source does not raise.
 */
export function removeSignal(store: Store, name: string): void {
  const source = store.getSource();
  if (!activeOwnerHasBehaviorGraph(source)) {
    return;
  }
  const signals = graphSignals(activeGraph(source, "behaviorGraph"));
  if (!signals.includes(name)) {
    return;
  }
  const removed = withSignals(
    source,
    signals.filter((signal) => signal !== name),
  );
  const slot = signalSlot(name);
  store.commit(
    withGraph(removed, "behaviorGraph", (graph) => ({
      ...graph,
      outputBindings: graph.outputBindings.filter((binding) => binding.slot !== slot),
    })),
    "structural",
  );
}

/**
 * Renames the signal `oldName` of the active emitter: its slot, the wire raising it, and every
 * reaction on it. Returns `false` for an undeclared `oldName` or an invalid or taken new name.
 */
export function renameSignal(store: Store, oldName: string, newName: string): boolean {
  const trimmed = newName.trim();
  const source = store.getSource();
  if (!activeOwnerHasBehaviorGraph(source)) {
    return false;
  }
  const signals = graphSignals(activeGraph(source, "behaviorGraph"));
  if (!signals.includes(oldName) || !isValidSignalName(trimmed)) {
    return false;
  }
  if (trimmed === oldName) {
    return true;
  }
  if (signals.includes(trimmed)) {
    return false;
  }
  const oldSlot = signalSlot(oldName);
  const newSlot = signalSlot(trimmed);
  const renamed = withGraph(
    withSignals(
      source,
      signals.map((signal) => (signal === oldName ? trimmed : signal)),
    ),
    "behaviorGraph",
    (graph) => ({
      ...graph,
      outputBindings: graph.outputBindings.map((binding) =>
        binding.slot === oldSlot ? { ...binding, slot: newSlot } : binding,
      ),
    }),
  );
  store.commit(withReactionsRenamed(renamed, oldName, trimmed), "structural");
  return true;
}

function withSignals(source: SourceState, signals: readonly string[]): SourceState {
  return withGraph(source, "behaviorGraph", (graph) => {
    const sink = graph.nodes[UPDATE_SINK_ID];
    return sink === undefined
      ? graph
      : {
          ...graph,
          nodes: {
            ...graph.nodes,
            [UPDATE_SINK_ID]: {
              ...sink,
              parameters: { ...sink.parameters, [UPDATE_SIGNALS_PARAM]: [...signals] },
            },
          },
        };
  });
}

/** Every reaction on the active emitter's signal `oldName`, firing on `newName` instead. */
function withReactionsRenamed(source: SourceState, oldName: string, newName: string): SourceState {
  const owner = resolveGraphOwner(source.scene);
  if (owner?.kind !== "emitter") {
    return source;
  }
  return {
    ...source,
    scene: {
      ...source.scene,
      emitters: source.scene.emitters.map((emitter) => ({
        ...emitter,
        reactions: emitter.reactions.map((reaction) =>
          reaction.source === owner.id && sameParticleEvent(reaction.on, { signal: oldName })
            ? { ...reaction, on: { signal: newName } }
            : reaction,
        ),
      })),
    },
  };
}
