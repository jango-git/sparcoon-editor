import { describe, expect, it } from "vitest";

import { importParticleFiles, isImportFile } from "../../src/import/particleImport";
import { encodeRgbaPng } from "../../src/util/png";

/** Keys Cocos Creator writes in its files. */
const TYPE = "__type__";
const ID = "__id__";
const UUID = "__uuid__";

const PREFAB = `%YAML 1.1
--- !u!1 &1
GameObject:
  m_Name: Fire
--- !u!4 &2
Transform:
  m_GameObject: {fileID: 1}
  m_LocalRotation: {x: 0, y: 0, z: 0, w: 1}
  m_LocalPosition: {x: 0, y: 0, z: 0}
  m_LocalScale: {x: 1, y: 1, z: 1}
  m_Father: {fileID: 0}
--- !u!198 &3
ParticleSystem:
  m_GameObject: {fileID: 1}
`;

describe("importParticleFiles", () => {
  it("tells apart effects of one name by the path they were read from", async () => {
    const bytes = new TextEncoder().encode(PREFAB);
    const projects = await importParticleFiles([
      { path: "Assets/Small/Fire.prefab", bytes },
      { path: "Assets/Big/Fire.prefab", bytes },
    ]);
    expect(projects.map((project) => [project.name, project.path]).sort()).toEqual([
      ["Fire", "Assets/Big/Fire.prefab"],
      ["Fire", "Assets/Small/Fire.prefab"],
    ]);
  });

  it("reads packages, prefabs, materials, shaders, images and their meta files only", () => {
    expect(
      [
        "Effects.unitypackage",
        "Assets/Fire.prefab",
        "Assets/Fire.prefab.meta",
        "Assets/Spark.mat",
        "Assets/Spark.TGA",
        "Assets/Glow.shader.meta",
        "Assets/Music.ogg",
        "Assets/Music.ogg.meta",
        "Assets/Hero.fbx",
      ].filter(isImportFile),
    ).toEqual([
      "Effects.unitypackage",
      "Assets/Fire.prefab",
      "Assets/Fire.prefab.meta",
      "Assets/Spark.mat",
      "Assets/Spark.TGA",
      "Assets/Glow.shader.meta",
    ]);
  });

  it("reads a Cocos Creator project folder, its textures through their meta files", async () => {
    const encoder = new TextEncoder();
    const image = "eff1a6fb-243f-4863-9eb8-740b8953797d";
    const material = "9abf6786-303f-4a81-a7bf-d1266d244d73";
    const json = (value: unknown): Uint8Array<ArrayBuffer> => encoder.encode(JSON.stringify(value));
    const projects = await importParticleFiles([
      {
        path: "assets/Fire.prefab",
        bytes: json([
          { [TYPE]: "cc.Prefab", data: { [ID]: 1 } },
          { [TYPE]: "cc.Node", _name: "Fire", _components: [{ [ID]: 2 }] },
          {
            [TYPE]: "cc.ParticleSystem",
            _materials: [{ [UUID]: material }],
            renderer: { _renderMode: 0 },
          },
        ]),
      },
      { path: "assets/Fire.prefab.meta", bytes: json({ uuid: "11111111-2222", subMetas: {} }) },
      {
        path: "assets/fire.mtl",
        bytes: json({
          [TYPE]: "cc.Material",
          _effectAsset: { [UUID]: "d1346436-ac96-4271-b863-1f4fdead95b0" },
          _techIdx: 0,
          _props: [{ mainTexture: { [UUID]: `${image}@6c48a` } }],
        }),
      },
      { path: "assets/fire.mtl.meta", bytes: json({ uuid: material, subMetas: {} }) },
      {
        path: "assets/flame.png",
        bytes: await encodeRgbaPng({ width: 1, height: 1, pixels: new Uint8Array(4) }),
      },
      {
        path: "assets/flame.png.meta",
        bytes: json({ uuid: image, subMetas: { "6c48a": { uuid: `${image}@6c48a` } } }),
      },
    ]);
    expect(projects.map((project) => [project.name, project.path])).toEqual([
      ["Fire", "assets/Fire.prefab"],
    ]);
    const assets = (projects[0]?.source["assets"] ?? []) as readonly { name: string }[];
    expect(assets.map((asset) => asset.name)).toEqual(["flame"]);
  });
});
