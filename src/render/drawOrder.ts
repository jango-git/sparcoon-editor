/** The order the preview draws blended objects in, the one an exported effect has in the game. */

import type { RenderItem } from "three";

/**
 * Farther first. Objects at the same depth stay in the order of the scene graph, while three's own
 * sort breaks the tie by object id, which puts whatever was rebuilt last on top.
 */
export function compareBlendedItems(first: RenderItem, second: RenderItem): number {
  return (
    first.groupOrder - second.groupOrder ||
    first.renderOrder - second.renderOrder ||
    second.z - first.z
  );
}
