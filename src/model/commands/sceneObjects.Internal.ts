/** What the emitter and the mesh commands share. */

import type { SceneModel } from "../editorState";
import type { Store } from "../store";

export function commitScene(store: Store, scene: SceneModel, kind: "structural" | "view"): void {
  store.commit({ ...store.getSource(), scene }, kind);
}

/** `base` itself, or with the first number from 2 up that no object of the list has taken. */
export function uniqueName(base: string, objects: readonly { readonly name: string }[]): string {
  const taken = new Set(objects.map((object) => object.name));
  if (!taken.has(base)) {
    return base;
  }
  let number = 2;
  while (taken.has(`${base} ${number}`)) {
    number += 1;
  }
  return `${base} ${number}`;
}
