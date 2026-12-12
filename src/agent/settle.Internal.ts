/**
 * Waiting for the preview to show the document as it stands. A commit schedules the recompute on
 * the next animation frame, and the libraries start decoding the assets it names. A decode that
 * lands schedules another recompute, so after the decodes end two more frames cover it and the
 * rebind that follows.
 */

import type { AssetDecodes } from "../render/assetDecodes";

export function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });
}

export async function settle(decodes: Pick<AssetDecodes, "idle">): Promise<void> {
  await nextFrame();
  await decodes.idle();
  await nextFrame();
  await nextFrame();
}
