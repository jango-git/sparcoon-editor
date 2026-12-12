/**
 * What the graphs of one imported particle system need beyond the system: ids, textures, room,
 * how it is tied to the systems it fires and is fired by, and which of its start values its
 * graphs share through attributes.
 */

import type { DurationTracks } from "./durationTracks";
import type { IdSource } from "./graphBuilder";
import { type Note, sizeScalars } from "./graphValues";
import type { ParticleSystem } from "./particleModel";

/** What a particle can take from the particle that fired it. */
export type InheritedValue = "color" | "size" | "rotation" | "lifetime";

/** The signal a system's particles raise at each collision, for the systems it fires then. */
export const COLLISION_SIGNAL = "collision";

/** The attributes start values are stored in, for another graph or a fired particle to read. */
export const START_COLOR = "startColor";
export const START_SIZE = "startSize";
export const START_ROTATION = "startRotation";
/** The fraction of its lifetime a particle has left, for the particles it fires. */
export const LIFE_LEFT = "lifeLeft";

export interface EmitterGraphContext {
  readonly nextId: IdSource;
  /** The texture assets its particles and its trail are drawn with, or `undefined` for none. */
  readonly textureName: string | undefined;
  readonly trailTextureName: string | undefined;
  readonly capacity: number;
  readonly note: Note;
  /** What its particles take from the particle that fired them. */
  readonly inherits: ReadonlySet<InheritedValue>;
  /** What its particles hand over to the particles they fire. */
  readonly handsOver: ReadonlySet<InheritedValue>;
  /** Whether its particles raise {@link COLLISION_SIGNAL}, which fires another system. */
  readonly signalsCollision: boolean;
  /**
   * Lays out its values over the system's duration on the timeline, or `undefined` for a system
   * other systems fire, whose duration starts anew at each firing.
   */
  readonly tracks: DurationTracks | undefined;
}

/** The context of one system's graphs, with what follows from it. */
export interface SystemGraphContext extends EmitterGraphContext {
  readonly stored: StoredStarts;
}

/** Which start values a system's spawn stores as attributes, read by its other graphs. */
export interface StoredStarts {
  readonly color: boolean;
  readonly size: boolean;
  readonly rotation: boolean;
}

/**
 * The start values `system` stores: those it hands over or inherits, and a size that follows a
 * curve over the system's duration, which only the spawn reads at the moment of birth.
 */
export function storedStarts(system: ParticleSystem, context: EmitterGraphContext): StoredStarts {
  const shared = (value: InheritedValue): boolean =>
    context.handsOver.has(value) || context.inherits.has(value);
  const sizeOverDuration =
    context.tracks !== undefined &&
    sizeScalars(system.main.startSize).some(
      (scalar) => scalar.kind === "curve" || scalar.kind === "curveRange",
    );
  return {
    color: shared("color"),
    size: shared("size") || sizeOverDuration,
    rotation: shared("rotation"),
  };
}
