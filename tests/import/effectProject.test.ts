import { describe, expect, it } from "vitest";

import { linkReaction, reactionSourceOf } from "../../src/domain/reactionLinking";
import { readRenderSinkConfig } from "../../src/domain/sinkMeta";
import { effectProject } from "../../src/import/effectProject";
import type {
  EmissionModule,
  ImportedEffect,
  MainModule,
  ParticleSystem,
  Scalar,
} from "../../src/import/particleModel";
import type { EmitterDoc } from "../../src/model/editorState";
import { compileEmitter } from "../../src/persistence/exportCompile";
import { normalizeSource } from "../../src/persistence/loadState";

const constant = (value: number): Scalar => ({ kind: "constant", value });

const MAIN: MainModule = {
  duration: 2,
  looping: false,
  prewarm: false,
  startDelay: constant(0),
  startLifetime: { kind: "range", min: 0.5, max: 1 },
  startSpeed: constant(3),
  startSize: { kind: "uniform", size: { kind: "range", min: 0.1, max: 0.3 } },
  startRotation: constant(0),
  startColor: { kind: "color", color: [1, 0.5, 0, 1] },
  gravityModifier: constant(1),
  simulationSpace: "world",
  simulationSpeed: 1,
  maxParticles: 1000,
};

function system(id: string, overrides: Partial<ParticleSystem>): ParticleSystem {
  return {
    id,
    name: id,
    transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    main: MAIN,
    emission: undefined,
    shape: {
      kind: "cone",
      radius: 0.5,
      radiusThickness: 1,
      angle: Math.PI / 8,
      arc: Math.PI * 2,
      length: 5,
      donutRadius: 0.2,
      transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      randomDirection: 0,
      sphericalDirection: 0,
    },
    velocityOverLifetime: undefined,
    limitVelocity: undefined,
    inheritVelocity: undefined,
    forceOverLifetime: undefined,
    colorOverLifetime: undefined,
    colorBySpeed: undefined,
    sizeOverLifetime: undefined,
    sizeBySpeed: undefined,
    rotationOverLifetime: undefined,
    rotationBySpeed: undefined,
    noise: undefined,
    collision: undefined,
    textureSheet: undefined,
    trail: undefined,
    subEmitters: [],
    renderer: undefined,
    notes: [],
    ...overrides,
  };
}

const EFFECT: ImportedEffect = {
  name: "Burst",
  notes: [],
  systems: [
    system("Sparks", {
      emission: {
        rateOverTime: {
          kind: "curve",
          curve: [
            { time: 0, value: 1, inSlope: 0, outSlope: 0 },
            { time: 1, value: 0, inSlope: 0, outSlope: 0 },
          ],
          scale: 40,
        },
        rateOverDistance: constant(0),
        bursts: [{ time: 0, count: constant(20), cycles: 1, interval: 0.01, probability: 1 }],
      },
      sizeOverLifetime: {
        kind: "uniform",
        size: {
          kind: "curve",
          curve: [
            { time: 0, value: 1, inSlope: 0, outSlope: 0 },
            { time: 1, value: 0, inSlope: 0, outSlope: 0 },
          ],
          scale: 1,
        },
      },
      subEmitters: [
        {
          systemId: "Smoke",
          trigger: "death",
          inheritColor: false,
          inheritSize: false,
          inheritRotation: false,
          inheritLifetime: false,
        },
      ],
      renderer: {
        mode: "stretched",
        drawsParticles: true,
        material: {
          name: "Spark",
          texturePath: "Assets/Spark.png",
          textureScale: [1, 1],
          textureOffset: [0, 0],
          blend: "additive",
          tint: [1, 1, 1, 1],
          customShader: undefined,
        },
        trailMaterial: undefined,
        velocityScale: 0.1,
        lengthScale: 2,
      },
      notes: ["Trails left out"],
    }),
    system("Smoke", {
      main: { ...MAIN, looping: true, simulationSpace: "local" },
      emission: {
        rateOverTime: constant(0),
        rateOverDistance: constant(0),
        bursts: [{ time: 0, count: constant(2), cycles: 1, interval: 0.01, probability: 1 }],
      },
    }),
  ],
};

const SPARK_TEXTURE = {
  name: "spark",
  label: "Spark",
  dataUrl: "data:image/png;base64,iVBORw0KGgo=",
  width: 1,
  height: 1,
};

describe("effectProject", () => {
  const project = effectProject(EFFECT, new Map([["Assets/Spark.png", SPARK_TEXTURE]]));
  const source = normalizeSource(project.source);
  const emitterNamed = (name: string): EmitterDoc => {
    const emitter = source?.scene.emitters.find((candidate) => candidate.name === name);
    if (emitter === undefined) {
      throw new Error(`no emitter ${name}`);
    }
    return emitter;
  };
  const sparks = emitterNamed("Sparks");
  const smoke = emitterNamed("Smoke");

  it("loads as a project whose every emitter compiles", () => {
    expect(source?.scene.emitters).toHaveLength(2);
    for (const emitter of source?.scene.emitters ?? []) {
      expect(() => compileEmitter(emitter)).not.toThrow();
    }
    expect(source?.assets.map((asset) => asset.name)).toEqual(["spark"]);
  });

  it("lays a one-shot curve rate out as a play with a rate curve, and a burst as a burst", () => {
    const kinds = sparks.events.map((event) => event.kind).sort();
    expect(kinds).toEqual(["burst", "play"]);
    const play = sparks.events.find((event) => event.kind === "play");
    expect(play?.kind === "play" ? play.rate : 0).toBe(40);
    expect(play?.kind === "play" ? play.duration : 0).toBe(2);
    expect(play?.kind === "play" ? play.rateCurve?.points.length : 0).toBeGreaterThan(1);
  });

  it("draws the particles of a system with a renderer only", () => {
    expect(readRenderSinkConfig(sparks.renderGraph).drawParticles).toBe(true);
    expect(readRenderSinkConfig(smoke.renderGraph).drawParticles).toBe(false);
  });

  it("turns a death sub-emitter into a reaction of the emitter it fires", () => {
    expect(smoke.events).toEqual([]);
    expect(smoke.reactions).toEqual([
      expect.objectContaining({ source: sparks.id, on: "death", kind: "burst", count: 2 }),
    ]);
  });

  it("lists its notes, each in its emitter's behavior graph too", () => {
    expect(project.notes).toContain("Sparks: Trails left out");
    const comments = sparks.behaviorGraph.comments.map((comment) => comment.text);
    expect(comments.some((text) => text.startsWith("Import notes:"))).toBe(true);
    expect(comments.some((text) => text.includes("- Trails left out"))).toBe(true);
  });
});

describe("effectProject timing and sub-emitters", () => {
  const burstEvery = (interval: number, count: number): EmissionModule => ({
    rateOverTime: constant(0),
    rateOverDistance: constant(0),
    bursts: [{ time: 0, count: constant(count), cycles: 0, interval, probability: 1 }],
  });
  const capacityOf = (emitter: EmitterDoc): unknown =>
    emitter.behaviorGraph.nodes["out:spawn"].parameters["expectedCapacity"];
  const emittersOf = (effect: ImportedEffect): readonly EmitterDoc[] =>
    normalizeSource(effectProject(effect, new Map()).source)?.scene.emitters ?? [];

  it("keeps an endless effect's timeline as long as the repeats laid out on it", () => {
    const looping: ImportedEffect = {
      name: "Fire",
      notes: [],
      systems: [
        system("Flame", {
          main: { ...MAIN, looping: true, duration: 1 },
          emission: { ...burstEvery(0.5, 3), rateOverTime: constant(10) },
        }),
      ],
    };
    const source = normalizeSource(effectProject(looping, new Map()).source);
    const duration = source?.timeline.duration ?? 0;
    const bursts = source?.scene.emitters[0]?.events.filter((event) => event.kind === "burst");
    expect(duration).toBeGreaterThanOrEqual(10);
    expect(Math.max(...(bursts ?? []).map((event) => event.time))).toBeLessThanOrEqual(duration);
    expect(bursts?.length).toBeGreaterThan(10);
  });

  it("never plays a system fired only by a collision, and drops bursts of no particles", () => {
    const [parent, target] = emittersOf({
      name: "Hit",
      notes: [],
      systems: [
        system("Parent", {
          emission: burstEvery(1, 0),
          subEmitters: [
            {
              systemId: "Debris",
              trigger: "collision",
              inheritColor: false,
              inheritSize: false,
              inheritRotation: false,
              inheritLifetime: false,
            },
          ],
        }),
        system("Debris", { emission: burstEvery(1, 5) }),
      ],
    });
    expect(parent.events).toEqual([]);
    expect(target.events).toEqual([]);
  });

  it("gives a death sub-emitter room for every parent particle dying", () => {
    const [, splash] = emittersOf({
      name: "Rain",
      notes: [],
      systems: [
        system("Drops", {
          main: { ...MAIN, startLifetime: constant(1) },
          emission: { ...burstEvery(1, 0), rateOverTime: constant(50) },
          subEmitters: [
            {
              systemId: "Splash",
              trigger: "death",
              inheritColor: false,
              inheritSize: false,
              inheritRotation: false,
              inheritLifetime: false,
            },
          ],
        }),
        system("Splash", {
          main: { ...MAIN, startLifetime: constant(1) },
          emission: burstEvery(1, 10),
        }),
      ],
    });
    expect(capacityOf(splash)).toBeGreaterThanOrEqual(500);
  });
});

describe("effectProject modules on the editor's nodes", () => {
  const firing = (
    trigger: "birth" | "death" | "collision",
    inherits: boolean,
  ): ParticleSystem["subEmitters"][number] => ({
    systemId: "Child",
    trigger,
    inheritColor: inherits,
    inheritSize: inherits,
    inheritRotation: inherits,
    inheritLifetime: inherits,
  });
  const bursting: EmissionModule = {
    rateOverTime: constant(0),
    rateOverDistance: constant(0),
    bursts: [{ time: 0, count: constant(4), cycles: 1, interval: 0.01, probability: 1 }],
  };
  const COLLIDING: ParticleSystem["collision"] = {
    planes: [{ point: [0, -1, 0], normal: [0, 1, 0] }],
    bounce: constant(0.5),
    dampen: constant(0.2),
    lifetimeLoss: constant(0.5),
    minKillSpeed: 0.1,
    maxKillSpeed: 10000,
    radiusScale: 1,
  };
  const emittersOf = (systems: readonly ParticleSystem[]): readonly EmitterDoc[] =>
    normalizeSource(effectProject({ name: "Effect", notes: [], systems }, new Map()).source)?.scene
      .emitters ?? [];

  it("raises a collision signal off its planes, and fires the collision sub-emitter on it", () => {
    const [parent, child] = emittersOf([
      system("Parent", {
        emission: bursting,
        collision: COLLIDING,
        subEmitters: [firing("collision", false)],
      }),
      system("Child", { emission: bursting }),
    ]);
    expect(compileEmitter(parent).kernel.update.signals?.map((signal) => signal.name)).toEqual([
      "collision",
    ]);
    expect(child.reactions).toEqual([
      expect.objectContaining({ source: parent.id, on: { signal: "collision" } }),
    ]);
    expect(() => compileEmitter(child)).not.toThrow();
  });

  it("hands the start values and the life left over to the particles a sub-emitter fires", () => {
    const [parent, child] = emittersOf([
      system("Parent", {
        emission: bursting,
        collision: COLLIDING,
        subEmitters: [firing("collision", true)],
      }),
      system("Child", { emission: bursting }),
    ]);
    const source = reactionSourceOf(compileEmitter(parent).kernel);
    const inherits = compileEmitter(child).kernel.inherit?.entries ?? [];
    expect(inherits).toHaveLength(4);
    const link = linkReaction(source, { signal: "collision" }, inherits);
    expect(link.issues).toEqual([]);
    expect(link.copies.length).toBeGreaterThan(0);
  });

  it("draws only the trail with Render Mode None, and nothing with the renderer off", () => {
    const trail: ParticleSystem["trail"] = {
      mode: "particles",
      ratio: 1,
      lifetime: constant(0.5),
      minVertexDistance: 0.2,
      dieWithParticles: true,
      sizeAffectsWidth: false,
      inheritParticleColor: false,
      colorOverLifetime: { kind: "color", color: [1, 1, 1, 1] },
      widthOverTrail: constant(1),
      colorOverTrail: { kind: "color", color: [1, 1, 1, 1] },
    };
    const [trailOnly, off] = emittersOf([
      system("TrailOnly", {
        emission: bursting,
        trail,
        renderer: {
          mode: "vertical",
          drawsParticles: false,
          material: undefined,
          trailMaterial: undefined,
          velocityScale: 0,
          lengthScale: 2,
        },
      }),
      system("Off", { emission: bursting, trail }),
    ]);
    expect(readRenderSinkConfig(trailOnly.renderGraph).drawParticles).toBe(false);
    expect(trailOnly.trailGraph).toBeDefined();
    expect(compileEmitter(trailOnly).trail).toBeDefined();
    expect(off.trailGraph).toBeUndefined();
  });

  it("draws a trail and blends a premultiplied texture by its own alpha", () => {
    const [emitter] = emittersOf([
      system("Trailed", {
        emission: bursting,
        trail: {
          mode: "particles",
          ratio: 1,
          lifetime: constant(0.5),
          minVertexDistance: 0.2,
          dieWithParticles: true,
          sizeAffectsWidth: true,
          inheritParticleColor: true,
          colorOverLifetime: { kind: "color", color: [1, 1, 1, 1] },
          widthOverTrail: constant(1),
          colorOverTrail: { kind: "color", color: [1, 1, 1, 0.5] },
        },
        renderer: {
          mode: "billboard",
          drawsParticles: true,
          material: {
            name: "Glow",
            texturePath: undefined,
            textureScale: [1, 1],
            textureOffset: [0, 0],
            blend: "premultiplied",
            tint: [1, 1, 1, 1],
            customShader: undefined,
          },
          trailMaterial: undefined,
          velocityScale: 0,
          lengthScale: 2,
        },
      }),
    ]);
    const ir = compileEmitter(emitter);
    expect(ir.trail).toBeDefined();
    const additivity = emitter.renderGraph.outputBindings.find(
      (binding) => binding.slot === "additivity",
    );
    const node =
      additivity === undefined ? undefined : emitter.renderGraph.nodes[additivity.from.nodeId];
    expect(node?.type).toBe("unary-op");
  });

  it("plays a system at its Simulation Speed, and follows a start speed over its duration", () => {
    const [emitter] = emittersOf([
      system("Fast", {
        main: {
          ...MAIN,
          simulationSpeed: 2,
          startSpeed: {
            kind: "curve",
            curve: [
              { time: 0, value: 0, inSlope: 0, outSlope: 0 },
              { time: 1, value: 1, inSlope: 0, outSlope: 0 },
            ],
            scale: 4,
          },
        },
        emission: { ...bursting, bursts: [{ ...bursting.bursts[0], time: 1 }] },
      }),
    ]);
    expect(emitter.events.map((event) => event.time)).toEqual([0.5]);
    const lifetime = Object.values(emitter.behaviorGraph.nodes).find(
      (node) => node.type === "lifetime",
    );
    expect([lifetime?.parameters["min"], lifetime?.parameters["max"]]).toEqual([0.25, 0.5]);
    const track = emitter.tracks.find((candidate) => candidate.name === "startSpeed");
    expect(track?.keys.at(-1)?.time).toBeCloseTo(1);
    expect(track?.keys.at(-1)?.value).toBeCloseTo(8);
    expect(() => compileEmitter(emitter)).not.toThrow();
  });
});

describe("effectProject materials", () => {
  it("samples a texture through its material's tiling and offset", () => {
    const strip: ParticleSystem = system("Ring", {
      renderer: {
        mode: "billboard",
        drawsParticles: true,
        material: {
          name: "Strip",
          texturePath: "Assets/Spark.png",
          textureScale: [1, 0.5],
          textureOffset: [0, 0.5],
          blend: "additive",
          tint: [1, 1, 1, 1],
          customShader: undefined,
        },
        trailMaterial: undefined,
        velocityScale: 0,
        lengthScale: 2,
      },
    });
    const source = normalizeSource(
      effectProject(
        { name: "Heal", notes: [], systems: [strip] },
        new Map([["Assets/Spark.png", SPARK_TEXTURE]]),
      ).source,
    );
    const emitter = source?.scene.emitters[0];
    const tile = Object.values(emitter?.renderGraph.nodes ?? {}).find(
      (node) => node.type === "tile-uv",
    );
    expect([tile?.parameters["tiles"], tile?.parameters["offset"]]).toEqual([
      [1, 0.5],
      [0, 0.5],
    ]);
    expect(() => (emitter === undefined ? undefined : compileEmitter(emitter))).not.toThrow();
  });
});
