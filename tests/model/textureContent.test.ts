import { NoColorSpace, SRGBColorSpace, Texture, TextureLoader } from "three";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TextureAsset } from "../../src/model/assets";
import { addTextureAsset, setTextureContent } from "../../src/model/commands";
import { createInitialState } from "../../src/model/defaultDocuments";
import { Store } from "../../src/model/store";
import { normalizeSource } from "../../src/persistence/loadState";
import { AssetDecodes } from "../../src/render/assetDecodes";
import { TextureRegistry } from "../../src/render/textureRegistry";

const NORMAL: TextureAsset = {
  name: "normal",
  label: "normal.png",
  dataUrl: "data:,x",
  width: 1,
  height: 1,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("texture content", () => {
  it("keeps data through a load and leaves the field out for color", () => {
    const source = createInitialState().source;
    const loaded = normalizeSource({
      ...source,
      assets: [
        { ...NORMAL, content: "data" },
        { ...NORMAL, name: "spark", content: "color" },
      ],
    });
    expect(loaded?.assets).toEqual([
      { ...NORMAL, content: "data" },
      { ...NORMAL, name: "spark" },
    ]);
  });

  it("sets content as one undo step, and a repeat changes nothing", () => {
    const store = new Store(createInitialState());
    addTextureAsset(store, NORMAL);
    setTextureContent(store, "normal", "data");
    const marked = store.getSource();
    expect(marked.assets[0]).toEqual({ ...NORMAL, content: "data" });
    setTextureContent(store, "normal", "data");
    expect(store.getSource()).toBe(marked);
    setTextureContent(store, "normal", "color");
    expect(store.getSource().assets[0]).toEqual(NORMAL);
    store.undo();
    expect(store.getSource().assets[0]).toEqual({ ...NORMAL, content: "data" });
  });

  it("previews color as sRGB and data as read, remaking the texture when content changes", () => {
    vi.spyOn(TextureLoader.prototype, "load").mockImplementation(() => new Texture());
    const registry = new TextureRegistry(() => undefined, new AssetDecodes());
    registry.sync([NORMAL]);
    const color = registry.resolve("normal");
    expect(color.colorSpace).toBe(SRGBColorSpace);
    const dispose = vi.spyOn(color, "dispose");

    registry.sync([{ ...NORMAL, content: "data" }]);
    const data = registry.resolve("normal");
    expect(data).not.toBe(color);
    expect(data.colorSpace).toBe(NoColorSpace);
    expect(dispose).toHaveBeenCalledOnce();
    registry.destroy();
  });

  it("keeps a texture's decode running until its image loaded or failed", async () => {
    const endings: (() => void)[] = [];
    vi.spyOn(TextureLoader.prototype, "load").mockImplementation(
      (_url, onLoad, _onProgress, onError) => {
        const texture = new Texture();
        endings.push(
          () => onLoad?.(texture),
          () => onError?.(new Error("broken image")),
        );
        return texture;
      },
    );
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const decodes = new AssetDecodes();
    const loaded: string[] = [];
    const registry = new TextureRegistry(() => loaded.push("loaded"), decodes);
    registry.sync([NORMAL, { ...NORMAL, name: "broken" }]);
    let idle = false;
    void decodes.idle().then(() => {
      idle = true;
    });
    const [loadNormal, , , failBroken] = endings;
    loadNormal();
    await Promise.resolve();
    expect(idle).toBe(false);
    failBroken();
    await decodes.idle();
    expect(loaded).toEqual(["loaded"]);
    registry.destroy();
  });
});
