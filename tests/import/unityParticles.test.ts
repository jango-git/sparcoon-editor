import { describe, expect, it } from "vitest";

import type { ParticleMaterial, ParticleSystem } from "../../src/import/particleModel";
import { readUnityEffect } from "../../src/import/unity/unityParticles";
import type { UnityReference } from "../../src/import/unity/unityValues";
import { parseUnityYaml } from "../../src/import/unity/unityYaml";

/** A `MinMaxCurve` holding constant `value`. */
function constant(value: number, indent: string): string {
  return `\n${indent}  minMaxState: 0\n${indent}  scalar: ${String(value)}`;
}

const PREFAB = `--- !u!1 &10
GameObject:
  m_Name: Fountain
--- !u!4 &11
Transform:
  m_GameObject: {fileID: 10}
  m_LocalRotation: {x: -0.70710677, y: 0, z: 0, w: 0.70710677}
  m_LocalPosition: {x: 0, y: 0, z: 2}
  m_LocalScale: {x: 1, y: 1, z: 1}
  m_Father: {fileID: 0}
--- !u!198 &12
ParticleSystem:
  m_GameObject: {fileID: 10}
  lengthInSec: 1.5
  looping: 1
  moveWithTransform: 1
  startDelay:${constant(0, "  ")}
  InitialModule:
    enabled: 1
    startLifetime:
      minMaxState: 3
      scalar: 2
      minScalar: 1
    startSpeed:${constant(5, "    ")}
    startSize:${constant(0.5, "    ")}
    startRotation:${constant(0.5, "    ")}
    startColor:
      minMaxState: 0
      maxColor: {r: 1, g: 0.5, b: 0, a: 1}
    gravityModifier:${constant(1, "    ")}
    maxNumParticles: 200
  ShapeModule:
    enabled: 1
    type: 4
    angle: 30
    radiusThickness: 1
    m_Position: {x: 0, y: 0, z: 1}
    m_Rotation: {x: 0, y: 0, z: 0}
    m_Scale: {x: 1, y: 1, z: 1}
    radius:
      value: 0.25
      mode: 0
    arc:
      value: 180
      mode: 0
  EmissionModule:
    enabled: 1
    rateOverTime:
      minMaxState: 1
      scalar: 40
      maxCurve:
        m_Curve:
        - time: 0
          value: 1
          inSlope: 0
          outSlope: -1
        - time: 1
          value: 0
          inSlope: -1
          outSlope: 0
    rateOverDistance:${constant(0, "      ")}
    m_Bursts:
    - time: 0.25
      countCurve:${constant(30, "        ")}
      cycleCount: 2
      repeatInterval: 0.5
      probability: 1
  ColorModule:
    enabled: 1
    gradient:
      minMaxState: 1
      maxGradient:
        key0: {r: 1, g: 1, b: 1, a: 1}
        key1: {r: 0, g: 0, b: 1, a: 0}
        ctime0: 0
        ctime1: 65535
        atime0: 0
        atime1: 32768
        m_Mode: 0
        m_NumColorKeys: 2
        m_NumAlphaKeys: 2
  RotationModule:
    enabled: 1
    curve:
      minMaxState: 3
      scalar: 2
      minScalar: 1
  CollisionModule:
    enabled: 1
  TrailModule:
    enabled: 0
  SubModule:
    enabled: 1
    subEmitters:
    - emitter: {fileID: 22}
      type: 2
      properties: 3
--- !u!199 &13
ParticleSystemRenderer:
  m_GameObject: {fileID: 10}
  m_RenderMode: 1
  m_Materials:
  - {fileID: 2100000, guid: abc, type: 2}
  m_VelocityScale: 0.2
  m_LengthScale: 1
  m_SortingFudge: 0
--- !u!1 &20
GameObject:
  m_Name: Splash
--- !u!4 &21
Transform:
  m_GameObject: {fileID: 20}
  m_LocalRotation: {x: 0, y: 0, z: 0, w: 1}
  m_LocalPosition: {x: 0, y: 0, z: 3}
  m_LocalScale: {x: 1, y: 1, z: 1}
  m_Father: {fileID: 11}
--- !u!198 &22
ParticleSystem:
  m_GameObject: {fileID: 20}
  InitialModule:
    enabled: 1
    size3D: 1
`;

const MATERIAL: ParticleMaterial = {
  name: "Drop",
  texturePath: "Textures/Drop.png",
  textureScale: [1, 1],
  textureOffset: [0, 0],
  blend: "additive",
  tint: [1, 1, 1, 1],
  customShader: undefined,
};

describe("readUnityEffect", () => {
  const references: UnityReference[] = [];
  const effect = readUnityEffect(parseUnityYaml(PREFAB), "Fountain", (reference) => {
    references.push(reference);
    return MATERIAL;
  });
  const [fountain, splash] = effect.systems;

  it("reads each system's modules, angles in radians and Z negated", () => {
    expect(fountain).toMatchObject({
      id: "10",
      name: "Fountain",
      main: {
        duration: 1.5,
        looping: true,
        simulationSpace: "world",
        startLifetime: { kind: "range", min: 1, max: 2 },
        startSpeed: { kind: "constant", value: 5 },
        startRotation: { kind: "constant", value: -0.5 },
        startColor: { kind: "color", color: [1, 0.5, 0, 1] },
        maxParticles: 200,
      },
      shape: { kind: "cone", radius: 0.25, transform: { position: [0, 0, -1] } },
      emission: {
        rateOverTime: { kind: "curve", scale: 40 },
        bursts: [
          {
            time: 0.25,
            count: { kind: "constant", value: 30 },
            cycles: 2,
            interval: 0.5,
            probability: 1,
          },
        ],
      },
      colorOverLifetime: {
        kind: "gradient",
        gradient: {
          colorKeys: [
            { time: 0, color: [1, 1, 1, 1] },
            { time: 1, color: [0, 0, 1, 0] },
          ],
          alphaKeys: [
            { time: 0, alpha: 1 },
            { time: 32768 / 65535, alpha: 0 },
          ],
          fixed: false,
        },
      },
      rotationOverLifetime: { kind: "range", min: -2, max: -1 },
      subEmitters: [
        {
          systemId: "20",
          trigger: "death",
          inheritColor: true,
          inheritSize: true,
          inheritRotation: false,
          inheritLifetime: false,
        },
      ],
      renderer: { mode: "stretched", material: MATERIAL, velocityScale: 0.2, lengthScale: 1 },
    });
    expect(fountain.shape?.angle).toBeCloseTo(Math.PI / 6);
    expect(fountain.shape?.arc).toBeCloseTo(Math.PI);
    expect(fountain.transform.position).toEqual([0, 0, 0]);
    expect(fountain.transform.rotation[0]).toBeCloseTo(Math.SQRT1_2);
    expect(references).toEqual([{ fileId: "2100000", guid: "abc" }]);
  });

  it("places a child system relative to the effect root, the root position left out", () => {
    expect(splash.transform.position.map((value) => Math.round(value * 1e6) / 1e6 + 0)).toEqual([
      0, 3, 0,
    ]);
    expect(splash.emission).toBeUndefined();
  });

  it("notes the modules it leaves out or reads in part", () => {
    expect(fountain.notes).toEqual(["Collision: no planes, the particles collide with nothing"]);
    expect(splash.main.startSize.kind).toBe("axes");
  });

  it("draws no particles without a renderer, with one off or one that draws only trails", () => {
    const rendered = (renderer: string): ParticleSystem | undefined =>
      readUnityEffect(
        parseUnityYaml(`--- !u!1 &1
GameObject:
  m_Name: Carrier
--- !u!198 &2
ParticleSystem:
  m_GameObject: {fileID: 1}
${renderer}`),
        "Carrier",
        () => undefined,
      ).systems[0];
    const renderer = (enabled: number, mode: number): string => `--- !u!199 &3
ParticleSystemRenderer:
  m_GameObject: {fileID: 1}
  m_Enabled: ${String(enabled)}
  m_RenderMode: ${String(mode)}
`;
    expect(splash.renderer).toBeUndefined();
    expect(splash.notes).toEqual(["Renderer: off, nothing is drawn"]);
    expect(rendered(renderer(0, 0))?.renderer).toBeUndefined();
    expect(rendered(renderer(1, 5))?.renderer?.drawsParticles).toBe(false);
    expect(rendered(renderer(1, 5))?.notes).toEqual([
      "Renderer: Render Mode None, the particles are not drawn",
    ]);
    expect(rendered(renderer(1, 0))?.renderer?.mode).toBe("billboard");
  });

  it("scales a system as its scaling mode says", () => {
    const system = (fileId: number, mode: number): string => `--- !u!1 &${String(fileId)}
GameObject:
  m_Name: Mode${String(mode)}
--- !u!4 &${String(fileId + 1)}
Transform:
  m_GameObject: {fileID: ${String(fileId)}}
  m_LocalRotation: {x: 0, y: 0, z: 0, w: 1}
  m_LocalPosition: {x: 0, y: 0, z: 0}
  m_LocalScale: {x: 3, y: 3, z: 3}
  m_Father: {fileID: 2}
--- !u!198 &${String(fileId + 2)}
ParticleSystem:
  m_GameObject: {fileID: ${String(fileId)}}
  scalingMode: ${String(mode)}
  ShapeModule:
    enabled: 1
    type: 0
    m_Scale: {x: 1, y: 1, z: 1}
`;
    const scaled = readUnityEffect(
      parseUnityYaml(`--- !u!1 &1
GameObject:
  m_Name: Root
--- !u!4 &2
Transform:
  m_GameObject: {fileID: 1}
  m_LocalRotation: {x: 0, y: 0, z: 0, w: 1}
  m_LocalPosition: {x: 5, y: 0, z: 0}
  m_LocalScale: {x: 2, y: 2, z: 2}
  m_Father: {fileID: 0}
${system(10, 0)}${system(20, 1)}${system(30, 2)}`),
      "Scaled",
      () => undefined,
    );
    const scales = scaled.systems.map((each) => [
      each.name,
      each.transform.scale.map(Math.round),
      each.shape?.transform.scale.map(Math.round),
    ]);
    expect(scales).toEqual([
      ["Mode0", [6, 6, 6], [1, 1, 1]],
      ["Mode1", [3, 3, 3], [1, 1, 1]],
      ["Mode2", [1, 1, 1], [6, 6, 6]],
    ]);
  });

  it("reads the emission and plain-number fields of Unity before 5.5", () => {
    const legacy = (type: number): ParticleSystem | undefined =>
      readUnityEffect(
        parseUnityYaml(`--- !u!1 &1
GameObject:
  m_Name: Old
--- !u!198 &2
ParticleSystem:
  m_GameObject: {fileID: 1}
  InitialModule:
    gravityModifier: 0.5
  EmissionModule:
    enabled: 1
    m_Type: ${String(type)}
    rate:
      scalar: 12
      minMaxState: 0
    m_BurstCount: 0
`),
        "Old",
        () => undefined,
      ).systems[0];
    const overTime = legacy(0);
    expect(overTime?.main.gravityModifier).toEqual({ kind: "constant", value: 0.5 });
    expect(overTime?.emission?.rateOverTime).toEqual({ kind: "constant", value: 12 });
    expect(overTime?.emission?.rateOverDistance).toEqual({ kind: "constant", value: 0 });
    expect(legacy(1)?.emission?.rateOverDistance).toEqual({ kind: "constant", value: 12 });
    expect(legacy(1)?.emission?.rateOverTime).toEqual({ kind: "constant", value: 0 });
  });
});
