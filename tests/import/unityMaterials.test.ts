import { describe, expect, it } from "vitest";

import { readUnityMaterial } from "../../src/import/unity/unityMaterials";

const BUILT_IN = "0000000000000000f000000000000000";

/** A `.mat` file with `shader`, `textures`, `floats` and `colors` as Unity writes them. */
function material(shader: string, textures: string, floats: string, colors: string): string {
  return `%YAML 1.1
--- !u!21 &2100000
Material:
  m_Name: Spark
  m_Shader: ${shader}
  m_SavedProperties:
    serializedVersion: 3
    m_TexEnvs:
${textures}
    m_Floats:
${floats}
    m_Colors:
${colors}
`;
}

const MAIN_TEXTURE = `    - _MainTex:
        m_Texture: {fileID: 2800000, guid: 0123456789abcdef0123456789abcdef, type: 3}
        m_Scale: {x: 1, y: 0.5}
        m_Offset: {x: 0, y: 0.5}`;

const lookup = (guid: string): { path: string; text: () => string } | undefined => {
  switch (guid) {
    case "0123456789abcdef0123456789abcdef":
      return { path: "Assets/Textures/Spark.tga", text: () => "" };
    case "fedcba9876543210fedcba9876543210":
      return {
        path: "Assets/Shaders/Glow.shader",
        text: () => 'Shader "Effects/Glow" {\n}',
      };
    default:
      return undefined;
  }
};

describe("readUnityMaterial", () => {
  it("reads a legacy additive particle shader by its ID, doubles its tint and keeps its tiling", () => {
    const read = readUnityMaterial(
      material(
        `{fileID: 200, guid: ${BUILT_IN}, type: 0}`,
        MAIN_TEXTURE,
        "    - _InvFade: 1",
        "    - _TintColor: {r: 0.5, g: 0.25, b: 0.5, a: 0.5}",
      ),
      lookup,
    );
    expect(read).toEqual({
      name: "Spark",
      texturePath: "Assets/Textures/Spark.tga",
      textureScale: [1, 0.5],
      textureOffset: [0, 0.5],
      blend: "additive",
      tint: [1, 0.5, 1, 1],
      customShader: undefined,
    });
  });

  it("reads a particle shader's blend from its blend factors", () => {
    const blendOf = (source: number, destination: number, shader = 211): string | undefined =>
      readUnityMaterial(
        material(
          `{fileID: ${String(shader)}, guid: ${shader === 211 ? BUILT_IN : "0123456789abcdef0123456789abcdef"}, type: 0}`,
          MAIN_TEXTURE,
          `    - _SrcBlend: ${String(source)}\n    - _DstBlend: ${String(destination)}`,
          "    - _Color: {r: 1, g: 1, b: 1, a: 1}",
        ),
        lookup,
      )?.blend;
    expect(blendOf(5, 10)).toBe("alpha");
    expect(blendOf(1, 10)).toBe("alpha");
    expect(blendOf(1, 10, 4800000)).toBe("premultiplied");
    expect(blendOf(5, 1)).toBe("additive");
    expect(blendOf(2, 0)).toBe("multiply");
    expect(blendOf(1, 0)).toBe("opaque");
  });

  it("reads a render pipeline particle shader's surface and blend", () => {
    const read = readUnityMaterial(
      material(
        "{fileID: 4800000, guid: 0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f, type: 3}",
        `    - _BaseMap:
        m_Texture: {fileID: 2800000, guid: 0123456789abcdef0123456789abcdef, type: 3}`,
        "    - _Surface: 1\n    - _Blend: 2",
        "    - _BaseColor: {r: 1, g: 0, b: 0, a: 1}",
      ),
      lookup,
    );
    expect(read?.blend).toBe("additive");
    expect(read?.tint).toEqual([1, 0, 0, 1]);
    expect(read?.texturePath).toBe("Assets/Textures/Spark.tga");
    expect(read?.customShader).toBeUndefined();
  });

  it("names another shader by its declaration and reads the older property layout", () => {
    const read = readUnityMaterial(
      material(
        "{fileID: 4800000, guid: fedcba9876543210fedcba9876543210, type: 3}",
        `    - first:
        name: _MainTex
      second:
        m_Texture: {fileID: 2800000, guid: 0123456789abcdef0123456789abcdef, type: 3}`,
        "    - first:\n        name: _Cutoff\n      second: 0.5",
        "    - first:\n        name: _Color\n      second: {r: 0, g: 1, b: 0, a: 1}",
      ),
      lookup,
    );
    expect(read?.customShader).toBe("Effects/Glow");
    expect(read?.texturePath).toBe("Assets/Textures/Spark.tga");
    expect(read?.tint).toEqual([0, 1, 0, 1]);
    expect(read?.blend).toBe("alpha");
  });
});
