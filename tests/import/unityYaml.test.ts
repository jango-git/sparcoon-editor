import { describe, expect, it } from "vitest";

import { parseUnityYaml } from "../../src/import/unity/unityYaml";

const FILE = `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!1 &8622313954327932452
GameObject:
  components:
  - component: {fileID: 8628346075846386780}
  - component: {fileID: 8461808735564895932}
  name: Impact Debris
  tags: []
--- !u!4 &8628346075846386780 stripped
Transform:
  position: {x: 1.5, y: -0, z: 2}
  father: {fileID: 0}
--- !u!198 &-123
ParticleSystem:
  lengthInSec: 2
  startDelay:
    minMaxState: 1
    maxCurve:
      curve:
      - serializedVersion: 3
        time: 0
        value: 1
      - serializedVersion: 3
        time: 1
        value: 0.5
  text: 'it''s a long
    line'
  quoted: "tab\\tand \\u0041"
  values:
  - 1
  - -2
  nested: {a: {b: [1, 2]}, c: 'x, y'}
`;

describe("parseUnityYaml", () => {
  it("reads each document's class, file ID, type and fields, scalars as text", () => {
    const [gameObject, transform, system] = parseUnityYaml(FILE);
    expect(gameObject).toMatchObject({
      classId: 1,
      fileId: "8622313954327932452",
      type: "GameObject",
      stripped: false,
      fields: {
        components: [
          { component: { fileID: "8628346075846386780" } },
          { component: { fileID: "8461808735564895932" } },
        ],
        name: "Impact Debris",
        tags: [],
      },
    });
    expect(transform).toMatchObject({
      classId: 4,
      stripped: true,
      fields: { position: { x: "1.5", y: "-0", z: "2" }, father: { fileID: "0" } },
    });
    expect(system.fileId).toBe("-123");
    expect(system.fields).toEqual({
      lengthInSec: "2",
      startDelay: {
        minMaxState: "1",
        maxCurve: {
          curve: [
            { serializedVersion: "3", time: "0", value: "1" },
            { serializedVersion: "3", time: "1", value: "0.5" },
          ],
        },
      },
      text: "it's a long line",
      quoted: "tab\tand A",
      values: ["1", "-2"],
      nested: { a: { b: ["1", "2"] }, c: "x, y" },
    });
  });
});
