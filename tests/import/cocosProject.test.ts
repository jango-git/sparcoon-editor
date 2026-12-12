import { describe, expect, it } from "vitest";

import {
  cocosAsset,
  cocosFolderFiles,
  isCocosProject,
  isReadCocosFile,
} from "../../src/import/cocos/cocosProject";

const encoder = new TextEncoder();

function file(path: string, text: string): { path: string; bytes: Uint8Array<ArrayBuffer> } {
  return { path, bytes: encoder.encode(text) };
}

const IMAGE = "eff1a6fb-243f-4863-9eb8-740b8953797d";

const IMAGE_META = JSON.stringify({
  ver: "1.0.27",
  importer: "image",
  uuid: IMAGE,
  subMetas: { "6c48a": { importer: "texture", uuid: `${IMAGE}@6c48a`, subMetas: {} } },
});

describe("Cocos Creator project files", () => {
  it("finds a file by its own UUID and by the UUIDs of the assets imported from it", () => {
    const files = cocosFolderFiles([
      file("assets/res/star.png", "png"),
      file("assets/res/star.png.meta", IMAGE_META),
      file("assets/prefabs/Fire.prefab", "[]"),
    ]);
    expect(cocosAsset(files, IMAGE)?.path).toBe("assets/res/star.png");
    expect(cocosAsset(files, `${IMAGE.toUpperCase()}@6c48a`)?.path).toBe("assets/res/star.png");
    expect(cocosAsset(files, `${IMAGE}@f9941`)?.path).toBe("assets/res/star.png");
    expect(files.prefabs().map((prefab) => prefab.path)).toEqual(["assets/prefabs/Fire.prefab"]);
  });

  it("tells a Cocos Creator project from a Unity one by its JSON meta files", () => {
    expect(isCocosProject([file("assets/res/star.png.meta", IMAGE_META)])).toBe(true);
    expect(isCocosProject([file("Assets/Fire.prefab.meta", "fileFormatVersion: 2\nguid: 0")])).toBe(
      false,
    );
  });

  it("reads prefabs, materials, effects, images and their meta files only", () => {
    expect(
      [
        "assets/Fire.prefab",
        "assets/Fire.prefab.meta",
        "assets/spark.mtl",
        "assets/glow.effect",
        "assets/star.png",
        "assets/Fire.scene",
        "assets/rotate.ts",
      ].filter(isReadCocosFile),
    ).toEqual([
      "assets/Fire.prefab",
      "assets/Fire.prefab.meta",
      "assets/spark.mtl",
      "assets/glow.effect",
      "assets/star.png",
    ]);
  });
});
