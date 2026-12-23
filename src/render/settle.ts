/**
 * Waiting for the preview to catch up with the document. A commit schedules the recompute on
 * the next animation frame, and the libraries start decoding the assets it names. A decode that
 * lands schedules another recompute, so after the decodes end two more frames cover it and the
 * rebind that follows.
 */

import type { AssetDecodes } from "./assetDecodes";

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

/** What a frame of the preview waits for. */
export interface PreviewWork {
  readonly decodes: Pick<AssetDecodes, "idle">;
  /** Whether some emitter still shows its last version while its GPU kernel builds. */
  readonly awaitsKernels: () => boolean;
}

/** Waits until a frame shows the document as it stands. Rejects with the reason of `signal`. */
export async function settlePreview(work: PreviewWork, signal?: AbortSignal): Promise<void> {
  await settle(work.decodes);
  while (work.awaitsKernels()) {
    signal?.throwIfAborted();
    await nextFrame();
    if (!work.awaitsKernels()) {
      await settle(work.decodes);
    }
  }
  signal?.throwIfAborted();
}

/** Waits until the document as it stands is compiled and its assets are decoded. */
export async function settle(decodes: Pick<AssetDecodes, "idle">): Promise<void> {
  await nextFrame();
  await decodes.idle();
  await nextFrame();
  await nextFrame();
}
