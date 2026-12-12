/**
 * Timeline agent edits: the scene-wide length and frame rate, each emitter's spawn events and
 * reactions to other emitters' particle births, deaths and signals, and (from {@link KeyframeEdits})
 * keyframes. An emitter spawns nothing until an event fires, so these are what make a capture show
 * particles. Times and durations snap to the frame grid, as they do in the editor.
 */

import type { FXEmissionBasis, FXParticleEventType } from "sparcoon";
import {
  asEmissionBasis,
  asParticleEventType,
  FX_EMISSION_BASES,
  FX_PARTICLE_EVENT_KINDS,
} from "sparcoon/editor";

import { canReact } from "../domain/reactions";
import { graphSignals } from "../domain/sinkMeta";
import { normalizeRateCurve } from "../domain/spawnActions";
import type { FXCurveData } from "../engine/core/nodes/FXParamSpec";
import {
  addBurstEvent,
  addPlayEvent,
  addReaction,
  type EventPatch,
  type ReactionPatch,
  removeEvent,
  removeReaction,
  setLiveEvents,
  setTimelineDuration,
  setTimelineFps,
  setTimelineLoop,
  updateEvent,
  updateReaction,
} from "../model/commands";
import {
  NO_RATE_CURVE,
  type Reaction,
  type SourceState,
  type SpawnAction,
  type TimelineEvent,
} from "../model/editorState";
import { isFiniteNumber, isRecord } from "../util/guards";
import { resolveOwner } from "./address.Internal";
import { requireBoolean, requireFiniteNumber } from "./arguments.Internal";
import { AgentError } from "./errors";
import { createKeyframeEdits, type KeyframeEdits } from "./keyframeEdits";
import type { EditSession } from "./transaction.Internal";

// The model's own patch shapes: a field the kind does not carry is refused here (requirePatch,
// requireReactionPatch), where the command would ignore it.
export type { EventPatch, ReactionPatch };

export interface TimelineEdits extends KeyframeEdits {
  setDuration(seconds: number): void;
  setFps(fps: number): void;
  /**
   * Loops the timeline (seamlessly), or plays it once and holds the last frame; the exported
   * effect then dispatches `"finished"` at the end.
   */
  setLoop(loop: boolean): void;
  /** Spawns `count` particles at once at `time`. Returns the event id. */
  addBurst(emitterId: string, time: number, count: number): string;
  /**
   * Emits `rate` particles per second - or, `over` `"distance"`, per world unit the emitter
   * travels (nothing while it stands still) - from `time` for `duration` seconds (0 = forever).
   */
  addPlay(
    emitterId: string,
    time: number,
    rate: number,
    duration: number,
    over?: FXEmissionBasis,
  ): string;
  /**
   * Patches an event's fields. A play's `rateCurve` multiplies its rate over a duration above 0:
   * `{ points: [{ position, value, interpolation? }] }`, each position a fraction of the duration
   * and each value a multiplier, smooth between points unless `interpolation` is `"sharp"`.
   * `{ points: [] }` removes it.
   */
  updateEvent(emitterId: string, eventId: string, patch: EventPatch): void;
  removeEvent(emitterId: string, eventId: string): void;
  /**
   * Plays the emitter's events in the editor only (`excluded: true`): previews and captures still
   * spawn from them, but the exported effect ships none, and the host code spawns through
   * `getEmitter(name).burst`/`play`. The events themselves stay either way.
   */
  setEventsExcluded(emitterId: string, excluded: boolean): void;
  /**
   * Spawns `count` particles on `emitterId` at every death of `sourceId`'s particles, from where
   * each died, one frame later. `sourceId` then simulates on the CPU. Refused when it would close a
   * cycle of reactions, birth and death ones alike (an emitter reacting to itself included).
   * Returns the reaction id.
   */
  addBurstOnDeath(emitterId: string, sourceId: string, count: number): string;
  /** Emits `rate` particles per second for `duration` seconds (above 0) on `emitterId` from where
   *  each of `sourceId`'s particles died. See {@link addBurstOnDeath}. */
  addPlayOnDeath(emitterId: string, sourceId: string, rate: number, duration: number): string;
  /**
   * Spawns `count` particles on `emitterId` at every birth of `sourceId`'s particles, from where
   * each was born, one frame later. Its births can inherit only what `sourceId`'s spawn writes.
   * Otherwise as {@link addBurstOnDeath}.
   */
  addBurstOnBirth(emitterId: string, sourceId: string, count: number): string;
  /** Emits `rate` particles per second for `duration` seconds (above 0) on `emitterId` from where
   *  each of `sourceId`'s particles was born. See {@link addBurstOnBirth}. */
  addPlayOnBirth(emitterId: string, sourceId: string, rate: number, duration: number): string;
  /**
   * Spawns `count` particles on `emitterId` wherever a particle of `sourceId` raises `signal`, one
   * frame later. `signal` must be declared on `sourceId`'s behavior graph (`addSignal`). Otherwise
   * as {@link addBurstOnDeath}.
   */
  addBurstOnSignal(emitterId: string, sourceId: string, signal: string, count: number): string;
  /** Emits `rate` particles per second for `duration` seconds (above 0) on `emitterId` from where
   *  a particle of `sourceId` raised `signal`. See {@link addBurstOnSignal}. */
  addPlayOnSignal(
    emitterId: string,
    sourceId: string,
    signal: string,
    rate: number,
    duration: number,
  ): string;
  /** Patches a reaction's fields, a play's `rateCurve` as {@link updateEvent} takes it. */
  updateReaction(emitterId: string, reactionId: string, patch: ReactionPatch): void;
  removeReaction(emitterId: string, reactionId: string): void;
}

function requireEmitter(source: SourceState, emitterId: string): string {
  if (resolveOwner(source, emitterId).kind !== "emitter") {
    throw new AgentError(
      "invalid_argument",
      `"${emitterId}" is a mesh; only emitters have events.`,
    );
  }
  return emitterId;
}

/**
 * An event's `time` argument. An object there is the whole event passed as one argument - refused
 * with the positional `signature` spelled out, rather than as a puzzling "time must be a number".
 */
function requireEventTime(signature: string, time: unknown): number {
  if (isRecord(time)) {
    throw new AgentError(
      "invalid_argument",
      `${signature} takes positional arguments, not an object.`,
    );
  }
  return requireFiniteNumber("time", time);
}

function requireEvent(source: SourceState, emitterId: string, eventId: string): TimelineEvent {
  const emitter = source.scene.emitters.find((candidate) => candidate.id === emitterId);
  const event = emitter?.events.find((candidate) => candidate.id === eventId);
  if (event === undefined) {
    throw new AgentError("not_found", `Emitter "${emitterId}" has no event "${eventId}".`);
  }
  return event;
}

/** The fields a patch may set on each event kind; the command ignores the others silently. */
const EVENT_FIELDS: Readonly<Record<TimelineEvent["kind"], readonly string[]>> = {
  burst: ["time", "count"],
  play: ["time", "rate", "duration", "over", "rateCurve"],
};

/** A play's `over` argument: one of the runtime's {@link FX_EMISSION_BASES}. */
function requireEmissionBasis(value: unknown): FXEmissionBasis {
  const basis = asEmissionBasis(value);
  if (basis === undefined) {
    throw new AgentError(
      "invalid_argument",
      `over must be one of ${FX_EMISSION_BASES.map((candidate) => `"${candidate}"`).join(", ")}.`,
    );
  }
  return basis;
}

function requirePatch(event: TimelineEvent, patch: EventPatch): EventPatch {
  for (const [key, value] of Object.entries(patch)) {
    if (!EVENT_FIELDS[event.kind].includes(key)) {
      throw new AgentError(
        "invalid_argument",
        `A ${event.kind} event has no field "${key}" (fields: ${EVENT_FIELDS[event.kind].join(", ")}).`,
      );
    }
    if (key === "over") {
      requireEmissionBasis(value);
    } else if (key !== "rateCurve") {
      requireFiniteNumber(key, value);
    }
  }
  const required = withRequiredRateCurve(patch);
  const duration = required.duration ?? (event.kind === "play" ? event.duration : 0);
  if (required.rateCurve !== undefined && required.rateCurve.points.length > 0 && !(duration > 0)) {
    throw new AgentError(
      "invalid_argument",
      "A rateCurve needs a play with a duration above 0 to lay the curve over.",
    );
  }
  return required;
}

/** `patch` with its rate curve read as the editor holds it (see {@link requireRateCurve}). */
function withRequiredRateCurve<T extends { readonly rateCurve?: FXCurveData }>(patch: T): T {
  return patch.rateCurve === undefined
    ? patch
    : { ...patch, rateCurve: requireRateCurve(patch.rateCurve) };
}

/**
 * A play's `rateCurve` argument: `{ points: [{ position, value, interpolation? }], min?, max? }`,
 * each position a fraction of the play's duration from 0 to 1, each value a multiplier of its rate
 * of 0 or more, and `min` and `max` the value window, both or neither. No points removes the curve.
 */
function requireRateCurve(value: unknown): FXCurveData {
  if (!isRecord(value) || !Array.isArray(value["points"])) {
    throw new AgentError(
      "invalid_argument",
      "rateCurve must be { points: [{ position, value, interpolation? }], min?, max? }, or " +
        "{ points: [] } to remove it.",
    );
  }
  const points = value["points"] as readonly unknown[];
  if (points.length === 0) {
    return NO_RATE_CURVE;
  }
  points.forEach(requireRateCurvePoint);
  const { min, max } = value;
  if (
    (min !== undefined || max !== undefined) &&
    !(isFiniteNumber(min) && isFiniteNumber(max) && min >= 0 && max > min)
  ) {
    throw new AgentError(
      "invalid_argument",
      "rateCurve.min and rateCurve.max must be given together, as finite numbers with 0 <= min < max.",
    );
  }
  const curve = normalizeRateCurve(value);
  if (curve === undefined) {
    throw new AgentError("invalid_argument", "rateCurve has no point.");
  }
  return curve;
}

/** Throws unless `point` is a rate curve point (see {@link requireRateCurve}). */
function requireRateCurvePoint(point: unknown, index: number): void {
  const subject = `rateCurve.points[${String(index)}]`;
  if (!isRecord(point)) {
    throw new AgentError(
      "invalid_argument",
      `${subject} must be { position, value, interpolation? }.`,
    );
  }
  const { position, value, interpolation } = point;
  if (!isFiniteNumber(position) || position < 0 || position > 1) {
    throw new AgentError("invalid_argument", `${subject}.position must be a number in [0, 1].`);
  }
  if (!isFiniteNumber(value) || value < 0) {
    throw new AgentError("invalid_argument", `${subject}.value must be a finite number >= 0.`);
  }
  if (interpolation !== undefined && interpolation !== "smooth" && interpolation !== "sharp") {
    throw new AgentError(
      "invalid_argument",
      `${subject}.interpolation must be "smooth" or "sharp".`,
    );
  }
}

function requireReaction(source: SourceState, emitterId: string, reactionId: string): Reaction {
  const emitter = source.scene.emitters.find((candidate) => candidate.id === emitterId);
  const reaction = emitter?.reactions.find((candidate) => candidate.id === reactionId);
  if (reaction === undefined) {
    throw new AgentError("not_found", `Emitter "${emitterId}" has no reaction "${reactionId}".`);
  }
  return reaction;
}

/** `sourceId` as an emitter of `source` - whether it may be reacted to is `canReact`'s call. */
function requireSourceEmitter(source: SourceState, sourceId: unknown): string {
  if (typeof sourceId !== "string") {
    throw new AgentError("invalid_argument", "sourceId must be an emitter id.");
  }
  return requireEmitter(source, sourceId);
}

/** Why `emitterId` may not react to an existing `sourceId` (see `canReact`). */
function cycleError(emitterId: string, sourceId: string): AgentError {
  return new AgentError(
    "invalid_argument",
    `"${emitterId}" cannot react to "${sourceId}": reactions may not form a cycle ` +
      "(an emitter reacting to itself included).",
  );
}

/**
 * A reaction's `on`: one of the runtime's {@link FX_PARTICLE_EVENT_KINDS}, or `{ signal: name }`
 * for a signal `sourceId` declares.
 */
function requireParticleEvent(
  source: SourceState,
  sourceId: string,
  value: unknown,
): FXParticleEventType {
  const type = asParticleEventType(value);
  if (type === undefined) {
    throw new AgentError(
      "invalid_argument",
      `on must be one of ${FX_PARTICLE_EVENT_KINDS.map((candidate) => `"${candidate}"`).join(", ")}, or { signal: name }.`,
    );
  }
  if (typeof type !== "string") {
    const emitter = source.scene.emitters.find((candidate) => candidate.id === sourceId);
    const signals = emitter === undefined ? [] : graphSignals(emitter.behaviorGraph);
    if (!signals.includes(type.signal)) {
      throw new AgentError(
        "invalid_argument",
        `"${sourceId}" raises no signal "${type.signal}" (its signals: ${signals.join(", ") || "none"}); declare it with addSignal on its behavior graph.`,
      );
    }
  }
  return type;
}

/** A reaction's burst of `count`, its argument checked. */
function burstAction(count: number): SpawnAction {
  return { kind: "burst", count: requireFiniteNumber("count", count) };
}

/** A reaction's play of `rate` for `duration` (above 0), its arguments checked. */
function playAction(rate: number, duration: number): SpawnAction {
  return {
    kind: "play",
    rate: requireFiniteNumber("rate", rate),
    duration: requirePositiveDuration(duration),
  };
}

function requirePositiveDuration(duration: unknown): number {
  const value = requireFiniteNumber("duration", duration);
  if (value <= 0) {
    throw new AgentError("invalid_argument", "A reaction's play needs a duration above 0.");
  }
  return value;
}

/** The fields a patch may set on each reaction kind. */
const REACTION_FIELDS: Readonly<Record<Reaction["kind"], readonly string[]>> = {
  burst: ["source", "on", "count"],
  play: ["source", "on", "rate", "duration", "rateCurve"],
};

function requireReactionPatch(
  source: SourceState,
  emitterId: string,
  reaction: Reaction,
  patch: ReactionPatch,
): ReactionPatch {
  let on: FXParticleEventType | undefined;
  for (const [key, value] of Object.entries(patch)) {
    if (!REACTION_FIELDS[reaction.kind].includes(key)) {
      throw new AgentError(
        "invalid_argument",
        `A ${reaction.kind} reaction has no field "${key}" (fields: ${REACTION_FIELDS[reaction.kind].join(", ")}).`,
      );
    }
    if (key === "source") {
      const sourceId = requireSourceEmitter(source, value);
      if (!canReact(source.scene.emitters, emitterId, sourceId, reaction.id)) {
        throw cycleError(emitterId, sourceId);
      }
    } else if (key === "on") {
      const sourceId = typeof patch.source === "string" ? patch.source : reaction.source;
      on = requireParticleEvent(source, sourceId, value);
    } else if (key === "duration") {
      requirePositiveDuration(value);
    } else if (key !== "rateCurve") {
      requireFiniteNumber(key, value);
    }
  }
  if (typeof patch.source === "string" && patch.on === undefined) {
    requireParticleEvent(source, patch.source, reaction.on);
  }
  return withRequiredRateCurve(on === undefined ? patch : { ...patch, on });
}

export function createTimelineEdits(session: EditSession): TimelineEdits {
  // Adds a reaction firing `on` a particle event, or explains why the command refused it. `action`
  // checks its own arguments, after the emitters'.
  const addOn = (
    on: FXParticleEventType,
    emitterId: string,
    sourceId: string,
    action: () => SpawnAction,
  ): string =>
    session.mutate((store) => {
      const source = store.getSource();
      const target = requireEmitter(source, emitterId);
      const from = requireSourceEmitter(source, sourceId);
      const event = requireParticleEvent(source, from, on);
      const id = addReaction(store, target, from, event, action());
      if (id === undefined) {
        throw cycleError(target, from);
      }
      return id;
    });

  return {
    ...createKeyframeEdits(session),

    setDuration: (seconds) =>
      session.mutate((store) =>
        setTimelineDuration(store, requireFiniteNumber("seconds", seconds)),
      ),

    setFps: (fps) =>
      session.mutate((store) => setTimelineFps(store, requireFiniteNumber("fps", fps))),

    setLoop: (loop) =>
      session.mutate((store) => setTimelineLoop(store, requireBoolean("loop", loop))),

    addBurst: (emitterId, time, count) =>
      session.mutate((store) =>
        addBurstEvent(
          store,
          requireEmitter(store.getSource(), emitterId),
          requireEventTime("addBurst(emitterId, time, count)", time),
          requireFiniteNumber("count", count),
        ),
      ),

    addPlay: (emitterId, time, rate, duration, over = "time") =>
      session.mutate((store) =>
        addPlayEvent(
          store,
          requireEmitter(store.getSource(), emitterId),
          requireEventTime("addPlay(emitterId, time, rate, duration, over?)", time),
          requireFiniteNumber("rate", rate),
          requireFiniteNumber("duration", duration),
          requireEmissionBasis(over),
        ),
      ),

    updateEvent: (emitterId, eventId, patch) =>
      session.mutate((store) => {
        const event = requireEvent(
          store.getSource(),
          requireEmitter(store.getSource(), emitterId),
          eventId,
        );
        updateEvent(store, emitterId, eventId, requirePatch(event, patch));
      }),

    removeEvent: (emitterId, eventId) =>
      session.mutate((store) => {
        requireEvent(store.getSource(), requireEmitter(store.getSource(), emitterId), eventId);
        removeEvent(store, emitterId, eventId);
      }),

    setEventsExcluded: (emitterId, excluded) =>
      session.mutate((store) =>
        setLiveEvents(
          store,
          requireEmitter(store.getSource(), emitterId),
          requireBoolean("excluded", excluded),
        ),
      ),

    addBurstOnDeath: (emitterId, sourceId, count) =>
      addOn("death", emitterId, sourceId, () => burstAction(count)),
    addPlayOnDeath: (emitterId, sourceId, rate, duration) =>
      addOn("death", emitterId, sourceId, () => playAction(rate, duration)),
    addBurstOnBirth: (emitterId, sourceId, count) =>
      addOn("birth", emitterId, sourceId, () => burstAction(count)),
    addPlayOnBirth: (emitterId, sourceId, rate, duration) =>
      addOn("birth", emitterId, sourceId, () => playAction(rate, duration)),
    addBurstOnSignal: (emitterId, sourceId, signal, count) =>
      addOn({ signal }, emitterId, sourceId, () => burstAction(count)),
    addPlayOnSignal: (emitterId, sourceId, signal, rate, duration) =>
      addOn({ signal }, emitterId, sourceId, () => playAction(rate, duration)),

    updateReaction: (emitterId, reactionId, patch) =>
      session.mutate((store) => {
        const source = store.getSource();
        const target = requireEmitter(source, emitterId);
        const reaction = requireReaction(source, target, reactionId);
        updateReaction(
          store,
          target,
          reactionId,
          requireReactionPatch(source, target, reaction, patch),
        );
      }),

    removeReaction: (emitterId, reactionId) =>
      session.mutate((store) => {
        requireReaction(
          store.getSource(),
          requireEmitter(store.getSource(), emitterId),
          reactionId,
        );
        removeReaction(store, emitterId, reactionId);
      }),
  };
}
