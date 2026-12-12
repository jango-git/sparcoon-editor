import { describe, expect, it } from "vitest";

import { CocosObjects } from "../../src/import/cocos/cocosJson";
import { type CocosAssets, readCocosEffect } from "../../src/import/cocos/cocosParticles";
import type { ImportedEffect } from "../../src/import/particleModel";

/** Keys Cocos Creator writes in its files. */
const TYPE = "__type__";
const ID = "__id__";
const UUID = "__uuid__";

const TEXTURE = "eff1a6fb-243f-4863-9eb8-740b8953797d";

const assets: CocosAssets = {
  material: () => undefined,
  texturePath: (uuid) => (uuid.startsWith(TEXTURE) ? "assets/res/star.png" : undefined),
};

const constant = (value: number): object => ({
  [TYPE]: "cc.CurveRange",
  mode: 0,
  constant: value,
});

/** A prefab of a root turned 90 degrees about X holding one system, and a nested prefab. */
function prefab(system: object, renderer: object): ImportedEffect {
  const objects = CocosObjects.parse(
    JSON.stringify([
      { [TYPE]: "cc.Prefab", data: { [ID]: 1 } },
      {
        [TYPE]: "cc.Node",
        _name: "Spell",
        _children: [{ [ID]: 2 }, { [ID]: 5 }],
        _components: [],
        _lpos: { x: 4, y: 0, z: 0 },
        _lrot: { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 },
        _lscale: { x: 1, y: 1, z: 1 },
      },
      {
        [TYPE]: "cc.Node",
        _name: "Sparks",
        _children: [],
        _components: [{ [ID]: 3 }],
        _lpos: { x: 0, y: 1, z: 0 },
        _lrot: { x: 0, y: 0, z: 0, w: 1 },
        _lscale: { x: 2, y: 2, z: 2 },
      },
      { [TYPE]: "cc.ParticleSystem", renderer: { [ID]: 4 }, _materials: [], ...system },
      { [TYPE]: "cc.ParticleSystemRenderer", ...renderer },
      { [TYPE]: "cc.Node", _prefab: { [ID]: 6 } },
      { [TYPE]: "cc.PrefabInfo", instance: { [ID]: 7 } },
      { [TYPE]: "cc.PrefabInstance" },
    ]),
  );
  if (objects === undefined) {
    throw new Error("not a Cocos file");
  }
  return readCocosEffect(objects, "Spell", assets);
}

describe("readCocosEffect", () => {
  const effect = prefab(
    {
      startLifetime: constant(2),
      gravityModifier: constant(1),
      _simulationSpace: 0,
      rateOverTime: constant(0),
      bursts: [
        {
          _time: 0,
          _repeatCount: 1,
          repeatInterval: 1,
          count: { mode: 3, constantMin: 5, constantMax: 10 },
        },
        { _time: 1, _repeatCount: 0, repeatInterval: 1, count: constant(5) },
      ],
      _velocityOvertimeModule: { _enable: true, x: constant(1), space: 1 },
      _trailModule: { _enable: true, lifeTime: constant(1), widthRatio: constant(0.5) },
      _shapeModule: { _enable: true, _shapeType: 2, emitFrom: 3, _angle: 0.5 },
    },
    { _renderMode: 1, _mainTexture: { [UUID]: `${TEXTURE}@6c48a` } },
  );
  const [system] = effect.systems;

  it("places a system under its parents, the root's position left out", () => {
    expect(effect.systems).toHaveLength(1);
    expect(system.name).toBe("Sparks");
    expect(system.transform.position.map((axis) => Number(axis.toFixed(6)) + 0)).toEqual([0, 0, 1]);
    expect(system.transform.scale.map((axis) => Number(axis.toFixed(6)) + 0)).toEqual([2, 2, 2]);
    expect(effect.notes).toEqual(["1 nested prefab(s) left out: import each on its own"]);
  });

  it("reads the values Cocos Creator plays: its gravity, its upper burst counts, no empty burst", () => {
    expect(system.main.gravityModifier).toEqual({ kind: "constant", value: 9.8 / 9.81 });
    expect(system.emission?.bursts).toEqual([
      { time: 0, count: { kind: "constant", value: 10 }, cycles: 1, interval: 1, probability: 1 },
    ]);
  });

  it("plays a module in the simulation space and a trail's lifetime in seconds", () => {
    expect(system.velocityOverLifetime?.space).toBe("world");
    expect(system.trail?.lifetime).toEqual({ kind: "constant", value: 0.5 });
    expect(system.shape).toMatchObject({ kind: "coneVolume", angle: 0.5 });
  });

  it("draws without a material with the default one and its renderer's texture", () => {
    expect(system.renderer?.mode).toBe("stretched");
    expect(system.renderer?.material).toMatchObject({
      texturePath: "assets/res/star.png",
      blend: "additive",
    });
    expect(system.renderer?.trailMaterial?.blend).toBe("additive");
  });

  it("leaves out what Use GPU does not play, and plays modules in the space they name", () => {
    const [onGpu] = prefab(
      {
        _simulationSpace: 1,
        gravityModifier: constant(1),
        _velocityOvertimeModule: { _enable: true, x: constant(1), space: 0 },
        _noiseModule: { _enable: true },
        _trailModule: { _enable: true },
      },
      { _useGPU: true },
    ).systems;
    expect(onGpu.velocityOverLifetime?.space).toBe("world");
    expect(onGpu.noise).toBeUndefined();
    expect(onGpu.trail).toBeUndefined();
    expect(onGpu.main.gravityModifier).toEqual({ kind: "constant", value: 0 });
    expect(onGpu.notes).toEqual([
      "Gravity Modifier: left out, since Use GPU does not play it",
      "Noise: left out, since Use GPU does not play it",
      "Trails: left out, since Use GPU does not play it",
    ]);
  });
});
