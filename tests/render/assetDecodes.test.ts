import { describe, expect, it } from "vitest";

import { AssetDecodes } from "../../src/render/assetDecodes";

/** Whether `promise` has settled once every queued task has run. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return done;
}

describe("AssetDecodes", () => {
  it("is idle at once with no decode running", async () => {
    expect(await settled(new AssetDecodes().idle())).toBe(true);
  });

  it("waits for every decode, those begun while it waits included", async () => {
    const decodes = new AssetDecodes();
    const endFirst = decodes.begin();
    const idle = decodes.idle();
    const endSecond = decodes.begin();
    endFirst();
    endFirst();
    expect(await settled(idle)).toBe(false);
    endSecond();
    expect(await settled(idle)).toBe(true);
  });

  it("counts a tracked decode as ended when it fails", async () => {
    const decodes = new AssetDecodes();
    decodes.track(Promise.reject(new Error("broken image")));
    expect(await settled(decodes.idle())).toBe(true);
  });
});
