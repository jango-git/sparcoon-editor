/** Dragging an emitter's label up or down the timeline to change where it stands in the scene. */

import { beginPointerDrag } from "../primitives/drag";
import { DRAG_THRESHOLD } from "./timelineTypes";

/** One emitter's rows: its header and the sub-rows under it. */
export interface EmitterBlock {
  readonly id: string;
  readonly rows: readonly HTMLElement[];
}

/** The gap `clientY` is nearest to: 0 above the first block, `edges.length` below the last. */
export function gapAt(
  edges: readonly { readonly top: number; readonly bottom: number }[],
  clientY: number,
): number {
  const below = edges.findIndex(({ top, bottom }) => clientY < (top + bottom) / 2);
  return below === -1 ? edges.length : below;
}

/** Where a block taken from `from` stands once it is dropped into `gap`. */
export function indexAfterDrop(from: number, gap: number): number {
  return gap > from ? gap - 1 : gap;
}

const MARK_CLASSES = ["is-drop-before", "is-drop-after"] as const;

/**
 * Follows a press on the label of block `id`. A line marks where the block would go; releasing
 * calls `onMove` with its new index, unless it stays where it was. A press on the label's buttons
 * or its rename field is left to them.
 */
export function beginEmitterReorder(
  down: PointerEvent,
  label: HTMLElement,
  id: string,
  blocks: readonly EmitterBlock[],
  onMove: (index: number) => void,
): void {
  const from = blocks.findIndex((block) => block.id === id);
  const onControl =
    down.target instanceof Element && down.target.closest("button, input") instanceof Element;
  if (down.button !== 0 || onControl || from === -1 || blocks.length < 2) {
    return;
  }
  const targetIndex = (clientY: number): number => {
    const edges = blocks.map(({ rows }) => ({
      top: rows[0]?.getBoundingClientRect().top ?? 0,
      bottom: rows.at(-1)?.getBoundingClientRect().bottom ?? 0,
    }));
    return indexAfterDrop(from, gapAt(edges, clientY));
  };
  const clearMark = (): void => {
    for (const row of blocks.flatMap((block) => block.rows)) {
      row.classList.remove(...MARK_CLASSES);
    }
  };
  beginPointerDrag(label, down, {
    threshold: DRAG_THRESHOLD,
    onDragStart: () => blocks[from]?.rows.forEach((row) => row.classList.add("is-moving")),
    onMove: (event) => {
      clearMark();
      const index = targetIndex(event.clientY);
      if (index < from) {
        blocks[index]?.rows[0]?.classList.add("is-drop-before");
      } else if (index > from) {
        blocks[index]?.rows.at(-1)?.classList.add("is-drop-after");
      }
    },
    onEnd: (event, dragged) => {
      clearMark();
      blocks[from]?.rows.forEach((row) => row.classList.remove("is-moving"));
      const index = targetIndex(event.clientY);
      if (dragged && event.type !== "pointercancel" && index !== from) {
        onMove(index);
      }
    },
  });
}
