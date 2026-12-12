/**
 * How the systems of an imported effect fire one another: each sub-emitter as a reaction of the
 * system it fires, and what the particles it fires take from their parents.
 */

import type { IdSource } from "./graphBuilder";
import { COLLISION_SIGNAL, type InheritedValue } from "./graphContext";
import type { ParticleSystem, SubEmitter } from "./particleModel";
import { burstCount, isNonPositive, TIMELINE_FPS } from "./timelineEvents";
import { scalarMean } from "./values";

/** How the systems of an effect fire one another. */
export interface SubEmitterWiring {
  /** The reactions of each system, by its id. */
  readonly reactionsOf: ReadonlyMap<string, unknown[]>;
  /** The systems whose particles fire each system through a reaction, by its id. */
  readonly parentsOf: ReadonlyMap<string, readonly ParticleSystem[]>;
  /** Every system another one fires, which plays only when fired. */
  readonly subEmitted: ReadonlySet<string>;
  /** What each system's particles take from the particles that fire them, by its id. */
  readonly inheritsOf: ReadonlyMap<string, ReadonlySet<InheritedValue>>;
  /** What each system's particles hand over to the particles they fire, by its id. */
  readonly handsOverOf: ReadonlyMap<string, ReadonlySet<InheritedValue>>;
  /** The systems whose particles raise the collision signal, which fires another system. */
  readonly signalsCollision: ReadonlySet<string>;
}

/**
 * The reactions the sub-emitters of `systems` become. A collision fires one through the collision
 * signal, only for planes the source system collides with. A sub-emitter fired by another
 * collision, a trigger or a script is left out with a note, and its system plays only when fired,
 * so never.
 */
export function subEmitterWiring(
  systems: readonly ParticleSystem[],
  emitterIds: ReadonlyMap<string, string>,
  nextId: IdSource,
  noteFor: (system: ParticleSystem, text: string) => void,
): SubEmitterWiring {
  const reactionsOf = new Map<string, unknown[]>();
  const parentsOf = new Map<string, ParticleSystem[]>();
  const subEmitted = new Set<string>();
  const inheritsOf = new Map<string, Set<InheritedValue>>();
  const signalsCollision = new Set<string>();
  for (const system of systems) {
    for (const subEmitter of system.subEmitters) {
      const target = systems.find((candidate) => candidate.id === subEmitter.systemId);
      const source = emitterIds.get(system.id);
      if (target === undefined || source === undefined) {
        continue;
      }
      subEmitted.add(target.id);
      const on = reactionEvent(system, subEmitter);
      if (on === undefined) {
        noteFor(
          system,
          subEmitter.trigger === "collision"
            ? "a collision sub-emitter left out: it collides with no plane"
            : `a ${subEmitter.trigger} sub-emitter left out`,
        );
        continue;
      }
      if (subEmitter.trigger === "birth") {
        noteFor(system, "a birth sub-emitter fires where a particle is born, not along its path");
      }
      const reaction = reactionOf(target, nextId("reaction"), source, on, (text) =>
        noteFor(target, text),
      );
      if (reaction !== undefined) {
        reactionsOf.set(target.id, [...(reactionsOf.get(target.id) ?? []), reaction]);
        parentsOf.set(target.id, [...(parentsOf.get(target.id) ?? []), system]);
        const inherits = inheritsOf.get(target.id) ?? new Set<InheritedValue>();
        for (const value of inheritedValues(subEmitter)) {
          inherits.add(value);
        }
        inheritsOf.set(target.id, inherits);
        if (subEmitter.trigger === "collision") {
          signalsCollision.add(system.id);
        }
      } else if (
        target.emission !== undefined &&
        !isNonPositive(target.emission.rateOverDistance)
      ) {
        noteFor(target, "emits along its parent's particles, left out");
      }
    }
  }
  const handsOverOf = new Map<string, Set<InheritedValue>>();
  for (const [target, inherits] of inheritsOf) {
    for (const parent of parentsOf.get(target) ?? []) {
      handsOverOf.set(parent.id, new Set([...(handsOverOf.get(parent.id) ?? []), ...inherits]));
    }
  }
  return { reactionsOf, parentsOf, subEmitted, inheritsOf, handsOverOf, signalsCollision };
}

/** The particle event of `source` that fires `subEmitter`, `undefined` for one left out. */
function reactionEvent(
  source: ParticleSystem,
  subEmitter: SubEmitter,
): "birth" | "death" | { readonly signal: string } | undefined {
  switch (subEmitter.trigger) {
    case "birth":
    case "death":
      return subEmitter.trigger;
    case "collision":
      return (source.collision?.planes?.length ?? 0) > 0 ? { signal: COLLISION_SIGNAL } : undefined;
    case "trigger":
    case "manual":
      return undefined;
  }
}

function inheritedValues(subEmitter: SubEmitter): InheritedValue[] {
  return [
    ...(subEmitter.inheritColor ? (["color"] as const) : []),
    ...(subEmitter.inheritSize ? (["size"] as const) : []),
    ...(subEmitter.inheritRotation ? (["rotation"] as const) : []),
    ...(subEmitter.inheritLifetime ? (["lifetime"] as const) : []),
  ];
}

/**
 * What `target` does when its parent's particle is born, dies or collides: its first bursts at
 * once, or its rate over its duration.
 */
function reactionOf(
  target: ParticleSystem,
  id: string,
  source: string,
  on: "birth" | "death" | { readonly signal: string },
  note: (text: string) => void,
): unknown {
  const emission = target.emission;
  if (emission === undefined) {
    return undefined;
  }
  const count = emission.bursts.reduce((sum, burst) => sum + burstCount(burst), 0);
  if (count > 0) {
    if (emission.bursts.length > 1 || !isNonPositive(emission.rateOverTime)) {
      note("fired as one burst of all its bursts' particles, its rate over time left out");
    }
    return { id, source, on, kind: "burst", count };
  }
  const rate = scalarMean(emission.rateOverTime);
  if (rate <= 0) {
    return undefined;
  }
  return {
    id,
    source,
    on,
    kind: "play",
    rate,
    duration: Math.max(target.main.duration, 1 / TIMELINE_FPS),
  };
}
