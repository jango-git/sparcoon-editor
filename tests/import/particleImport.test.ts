import { describe, expect, it } from "vitest";

import { importParticleFiles, isImportFile } from "../../src/import/particleImport";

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
});
