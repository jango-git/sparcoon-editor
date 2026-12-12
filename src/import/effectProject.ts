/**
 * An imported effect as an editor project: one emitter per particle system, its emission as
 * timeline events, its sub-emitters as reactions, and the textures it draws with. The result is
 * the raw source a project file holds, read back through the editor's own loading.
 */

import { DurationTracks } from "./durationTracks";
import { emitterGraphsOf } from "./emitterGraphs";
import { type IdSource, withNotes } from "./graphBuilder";
import type { ImportedEffect, ParticleSystem } from "./particleModel";
import { atSimulationSpeed } from "./simulationSpeed";
import { subEmitterWiring } from "./subEmitters";
import { emitsOverTime, eventsOf, TIMELINE_FPS } from "./timelineEvents";
import { scalarBounds, scalarMean } from "./values";

/** A texture the effect draws with, decoded, as a library asset. */
export interface ImportedTexture {
  readonly name: string;
  readonly label: string;
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
}

export interface EffectProject {
  /** The project's source as a project file holds it. */
  readonly source: Readonly<Record<string, unknown>>;
  /** What the import left out or only approximated, one line each. */
  readonly notes: readonly string[];
}

/** How long repeating bursts are laid out for when the effect plays without end. */
const REPEAT_SPAN = 10;
/** The most particles an emitter is given room for. */
const MAX_CAPACITY = 20000;

/**
 * The project of `effect`, its textures found in `textures` by the path a material names.
 */
export function effectProject(
  imported: ImportedEffect,
  textures: ReadonlyMap<string, ImportedTexture>,
): EffectProject {
  const effect = { ...imported, systems: imported.systems.map(atSimulationSpeed) };
  let counter = 0;
  const nextId: IdSource = (prefix) => {
    counter += 1;
    return `${prefix}_${String(counter)}`;
  };
  const notesOf = new Map<string, string[]>();
  const noteFor = (system: ParticleSystem, text: string): void => {
    notesOf.set(system.id, [...(notesOf.get(system.id) ?? []), text]);
  };
  const emitterIds = new Map(effect.systems.map((system) => [system.id, nextId("emitter")]));
  const wiring = subEmitterWiring(effect.systems, emitterIds, nextId, noteFor);

  const endless = effect.systems.some(
    (system) => !wiring.subEmitted.has(system.id) && system.main.looping && emitsOverTime(system),
  );
  const playedOnce = timelineDuration(effect.systems, wiring.subEmitted);
  const duration = endless ? Math.max(playedOnce, REPEAT_SPAN) : playedOnce;
  const usedTextures = new Map<string, ImportedTexture>();
  const notes = [...effect.notes];
  const emitters = effect.systems.map((system) => {
    const systemNotes: string[] = [...system.notes, ...(notesOf.get(system.id) ?? [])];
    const textureOf = (path: string | undefined): ImportedTexture | undefined => {
      if (path === undefined) {
        return undefined;
      }
      const texture = textures.get(path);
      if (texture === undefined) {
        systemNotes.push(`texture "${path}" not found`);
      } else {
        usedTextures.set(texture.name, texture);
      }
      return texture;
    };
    const texture = textureOf(system.renderer?.material?.texturePath);
    const trailTexture =
      system.trail === undefined
        ? undefined
        : textureOf(system.renderer?.trailMaterial?.texturePath);
    const subEmitted = wiring.subEmitted.has(system.id);
    const events = subEmitted ? [] : eventsOf(system, duration, nextId, systemNotes);
    const graphs = emitterGraphsOf(system, {
      nextId,
      textureName: texture?.name,
      trailTextureName: trailTexture?.name,
      capacity: capacityOf(system, peakParticles(system, wiring.parentsOf)),
      note: (text) => systemNotes.push(text),
      inherits: wiring.inheritsOf.get(system.id) ?? new Set(),
      handsOver: wiring.handsOverOf.get(system.id) ?? new Set(),
      signalsCollision: wiring.signalsCollision.has(system.id),
      tracks: subEmitted
        ? undefined
        : new DurationTracks(
            {
              start: Math.max(0, scalarMean(system.main.startDelay)),
              duration: Math.max(system.main.duration, 1 / TIMELINE_FPS),
              looping: system.main.looping,
              end: duration,
            },
            nextId,
          ),
    });
    const uniqueNotes = [...new Set(systemNotes)];
    notes.push(...uniqueNotes.map((text) => `${system.name}: ${text}`));
    return {
      id: emitterIds.get(system.id),
      name: system.name,
      behaviorGraph: withNotes(graphs.behaviorGraph, nextId("comment"), uniqueNotes),
      renderGraph: graphs.renderGraph,
      ...(graphs.trailGraph === undefined ? {} : { trailGraph: graphs.trailGraph }),
      tracks: graphs.tracks,
      events,
      reactions: wiring.reactionsOf.get(system.id) ?? [],
      transform: system.transform,
      transformTracks: [],
      liveChannels: [],
      liveParams: [],
    };
  });
  return {
    source: {
      name: effect.name,
      scene: {
        vfx: {
          id: nextId("vfx"),
          transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
          transformTracks: [],
        },
        emitters,
        activeEmitterId: emitters[0]?.id,
        meshes: [],
        activeGraphKind: "emitter",
      },
      assets: [...usedTextures.values()],
      environments: [],
      scenes: [],
      activeSceneName: "studio",
      meshAssets: [],
      volumeAssets: [],
      palette: [],
      timeline: { duration, fps: TIMELINE_FPS, loop: true },
    },
    notes,
  };
}

/** The timeline's length, until the last particle of a system played once has died. */
function timelineDuration(
  systems: readonly ParticleSystem[],
  subEmitted: ReadonlySet<string>,
): number {
  let end = 1;
  for (const system of systems) {
    const [, lifetime] = scalarBounds(system.main.startLifetime);
    const delay = Math.max(0, scalarMean(system.main.startDelay));
    const reach = subEmitted.has(system.id)
      ? lifetime
      : delay + system.main.duration + (system.main.looping ? 0 : lifetime);
    end = Math.max(end, reach);
  }
  return Math.ceil(end * TIMELINE_FPS) / TIMELINE_FPS;
}

/** Room for `peak` particles of `system`, within its own maximum. */
function capacityOf(system: ParticleSystem, peak: number): number {
  return Math.max(16, Math.min(MAX_CAPACITY, system.main.maxParticles, Math.ceil(peak * 1.25)));
}

/**
 * The most particles `system` holds at once. A system its parents fire holds what each living
 * parent particle releases, for as many parent lifetimes as its own particles live.
 */
function peakParticles(
  system: ParticleSystem,
  parentsOf: ReadonlyMap<string, readonly ParticleSystem[]>,
  visiting: ReadonlySet<string> = new Set(),
): number {
  const [, lifetime] = scalarBounds(system.main.startLifetime);
  const emission = system.emission;
  const bursts =
    emission?.bursts.reduce((sum, burst) => sum + scalarBounds(burst.count)[1], 0) ?? 0;
  const [, rate] = emission === undefined ? [0, 0] : scalarBounds(emission.rateOverTime);
  const parents = parentsOf.get(system.id);
  if (parents === undefined) {
    return Math.ceil(rate * lifetime + bursts * Math.max(1, Math.ceil(lifetime)) + 8);
  }
  const perParent = bursts > 0 ? bursts : rate * system.main.duration;
  const inside = new Set([...visiting, system.id]);
  let peak = 8;
  for (const parent of parents) {
    if (inside.has(parent.id)) {
      continue;
    }
    const [, parentLifetime] = scalarBounds(parent.main.startLifetime);
    const lifetimes = Math.max(1, Math.ceil(lifetime / Math.max(parentLifetime, 1 / TIMELINE_FPS)));
    peak += peakParticles(parent, parentsOf, inside) * perParent * lifetimes;
  }
  return Math.ceil(peak);
}
