import { describe, expect, it } from "vitest";

import { builtInMaterial, readCocosMaterial } from "../../src/import/cocos/cocosMaterials";
import type { AssetLookup } from "../../src/import/projectFiles";

/** Keys Cocos Creator writes in its files. */
const TYPE = "__type__";
const UUID = "__uuid__";
const TILING = "mainTiling_Offset";

const PARTICLE_EFFECT = "d1346436-ac96-4271-b863-1f4fdead95b0";
const TRAIL_EFFECT = "17debcc3-0a6b-4b8a-b00b-dc58b885581e";
const CUSTOM_EFFECT = "5c1b0c37-1111-4222-8333-444455556666";
const TEXTURE = "a66971c8-3dc2-425f-8076-178c4ce592ef";

/** A `.mtl` file as Cocos Creator saves one. */
function material(effect: string, technique: number | string, properties: object): string {
  return JSON.stringify({
    [TYPE]: "cc.Material",
    _name: "",
    _effectAsset: { [UUID]: effect },
    _techIdx: technique,
    _defines: [{}],
    _states: [{ blendState: { targets: [{}] } }],
    _props: [properties],
  });
}

const lookup: AssetLookup = (uuid) => {
  if (uuid.startsWith(TEXTURE)) {
    return { path: "assets/textures/Strip.png", text: () => "" };
  }
  if (uuid === CUSTOM_EFFECT) {
    return {
      path: "assets/effects/glow.effect",
      text: () =>
        "CCEffect %{\n  techniques:\n  - name: opaque\n    passes:\n    - vert: a\n  - name: add\n    passes:\n    - vert: a\n}%\n",
    };
  }
  return undefined;
};

describe("readCocosMaterial", () => {
  it("reads a built-in additive technique, doubles its tint and turns its tiling over", () => {
    const read = readCocosMaterial(
      material(PARTICLE_EFFECT, 0, {
        mainTexture: { [UUID]: `${TEXTURE}@6c48a` },
        [TILING]: { [TYPE]: "cc.Vec4", x: 1, y: 0.25, z: 0, w: 0.25 },
        tintColor: { [TYPE]: "cc.Color", r: 255, g: 51, b: 102, a: 255 },
      }),
      "assets/materials/strip.mtl",
      lookup,
    );
    expect(read).toEqual({
      name: "strip",
      texturePath: "assets/textures/Strip.png",
      textureScale: [1, 0.25],
      textureOffset: [0, 0.5],
      blend: "additive",
      tint: [2, 0.4, 0.8, 2],
      customShader: undefined,
    });
  });

  it("blends a technique as the effect it belongs to does", () => {
    const blendOf = (effect: string, technique: number | string): string | undefined =>
      readCocosMaterial(material(effect, technique, {}), "a.mtl", lookup)?.blend;
    expect(blendOf(PARTICLE_EFFECT, "1")).toBe("alpha");
    expect(blendOf(PARTICLE_EFFECT, 3)).toBe("additive");
    expect(blendOf(TRAIL_EFFECT, 1)).toBe("premultiplied");
    expect(blendOf(TRAIL_EFFECT, 3)).toBe("alpha");
  });

  it("leaves the tint out for a technique that has none", () => {
    const read = readCocosMaterial(
      material(PARTICLE_EFFECT, 4, { tintColor: { r: 0, g: 0, b: 0, a: 0 } }),
      "a.mtl",
      lookup,
    );
    expect(read?.tint).toEqual([1, 1, 1, 1]);
  });

  it("reads an effect of the project by its technique's name", () => {
    const read = readCocosMaterial(material(CUSTOM_EFFECT, 1, {}), "a.mtl", lookup);
    expect([read?.blend, read?.customShader]).toEqual(["additive", "glow"]);
  });

  it("reads Cocos Creator's own particle material as additive and untextured", () => {
    expect(builtInMaterial("ea7478b0-408d-4052-b703-f0d2355e095f")).toMatchObject({
      texturePath: undefined,
      blend: "additive",
    });
    expect(builtInMaterial(TEXTURE)).toBeUndefined();
    expect(readCocosMaterial("{}", "a.mtl", lookup)).toBeUndefined();
  });
});
