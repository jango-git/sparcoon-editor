/** Tells what changes the effect or its preview from the project's other fields. */

import type { SourceState } from "./editorState";
import type { Store } from "./store";

/** The fields of a project that the preview does not show. */
const UNSEEN: ReadonlySet<string> = new Set<keyof SourceState>([
  "name",
  "sharedPrograms",
  "webgl2Only",
  "palette",
  "spriteSheet",
]);

/** Whether two states of a project show the same effect. */
export function isSameEffect(one: SourceState, other: SourceState): boolean {
  return (Object.keys({ ...one, ...other }) as (keyof SourceState)[]).every(
    (key) => UNSEEN.has(key) || one[key] === other[key],
  );
}

/** Calls `listener` on each edit, undo and redo that changes the effect or its preview. */
export function onEffectChange(store: Store, listener: () => void): () => void {
  let previous = store.getSource();
  const compare = (): void => {
    const next = store.getSource();
    const isSame = isSameEffect(previous, next);
    previous = next;
    if (!isSame) {
      listener();
    }
  };
  const stops = [
    store.events.sourceStructureChanged.on(compare),
    store.events.sourceViewChanged.on(compare),
  ];
  return () => {
    for (const stop of stops) {
      stop();
    }
  };
}
