import { describe, expect, it } from "vitest";

import { AssetDecodes } from "../../src/render/assetDecodes";
import { AsyncLibraryCache, LibraryCache } from "../../src/render/libraryCache";

interface Asset {
  readonly name: string;
  readonly data: string;
}

describe("LibraryCache", () => {
  it("makes new assets, remakes changed ones and disposes the replaced and the gone", () => {
    const disposed: string[] = [];
    const cache = new LibraryCache<Asset, { of: string }>(
      (asset) => ({ of: asset.data }),
      (resource) => disposed.push(resource.of),
      (previous, next) => previous.data !== next.data,
    );
    cache.sync([
      { name: "a", data: "1" },
      { name: "b", data: "2" },
    ]);
    const kept = cache.get("a");
    cache.sync([
      { name: "a", data: "1" },
      { name: "b", data: "3" },
    ]);
    expect(cache.get("a")).toBe(kept);
    expect(cache.get("b")).toEqual({ of: "3" });
    expect(disposed).toEqual(["2"]);
    cache.sync([{ name: "b", data: "3" }]);
    expect(cache.get("a")).toBeUndefined();
    expect(Object.keys(cache.all())).toEqual(["b"]);
    cache.destroy();
    expect(disposed).toEqual(["2", "1", "3"]);
  });
});

describe("AsyncLibraryCache", () => {
  it("runs each decode in its decodes until the result is kept and announced", async () => {
    const decodes = new AssetDecodes();
    const finish: ((resource: { of: string }) => void)[] = [];
    const loaded: string[] = [];
    const cache = new AsyncLibraryCache<Asset, { of: string }>(
      () =>
        new Promise((resolve) => {
          finish.push(resolve);
        }),
      () => undefined,
      (previous, next) => previous.data !== next.data,
      () => loaded.push("loaded"),
      decodes,
    );
    cache.sync([{ name: "a", data: "1" }]);
    let idle = false;
    void decodes.idle().then(() => {
      idle = true;
    });
    await Promise.resolve();
    expect(idle).toBe(false);
    finish[0]?.({ of: "1" });
    await decodes.idle();
    expect(loaded).toEqual(["loaded"]);
    expect(cache.get("a")).toEqual({ of: "1" });
    cache.destroy();
  });
});
