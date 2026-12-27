/** Reads the timeline, the reactions and the transforms of a stored document. */

import { asEmissionBasis, asKeyEase, asParticleEventType } from "sparcoon/editor";

import { normalizeRateCurve } from "../domain/spawnActions";
import { nextIdentifier } from "../model/commands";
import { DEFAULT_TIMELINE } from "../model/defaultDocuments";
import {
  type AnimationTrack,
  emissionBasisField,
  type Keyframe,
  type Reaction,
  type SpawnAction,
  type TimelineEvent,
  type TimelineState,
} from "../model/editorState";
import {
  IDENTITY_TRANSFORM,
  type Quat,
  type Transform,
  TRANSFORM_CHANNELS,
  type TransformChannel,
  type TransformTrack,
} from "../model/transform";
import { asVec3, isFiniteNumber, isRecord } from "../util/guards";

/** A finite quaternion from `raw`, or `fallback` if any component is missing/non-finite. */
function readVec4(raw: unknown, fallback: Quat): Quat {
  if (!Array.isArray(raw)) {
    return fallback;
  }
  const [x, y, z, w] = raw;
  return isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(z) && isFiniteNumber(w)
    ? [x, y, z, w]
    : fallback;
}

/** Restores an entity's base transform, defaulting any missing/corrupt field to identity. */
export function normalizeTransform(raw: unknown): Transform {
  if (!isRecord(raw)) {
    return IDENTITY_TRANSFORM;
  }
  return {
    position: asVec3(raw["position"]) ?? IDENTITY_TRANSFORM.position,
    rotation: readVec4(raw["rotation"], IDENTITY_TRANSFORM.rotation),
    scale: asVec3(raw["scale"]) ?? IDENTITY_TRANSFORM.scale,
  };
}

export function normalizeTransformTracks(raw: unknown): readonly TransformTrack[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const tracks: TransformTrack[] = [];
  for (const value of raw) {
    if (!isRecord(value) || !TRANSFORM_CHANNELS.includes(value["channel"] as TransformChannel)) {
      continue;
    }
    if (!Array.isArray(value["keys"])) {
      continue;
    }
    const keys = value["keys"].filter(isKeyframe).map(normalizeKeyframe);
    tracks.push({ channel: value["channel"] as TransformChannel, keys });
  }
  return tracks;
}

export function normalizeLiveChannels(raw: unknown): readonly TransformChannel[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const channels = raw.filter((value): value is TransformChannel =>
    TRANSFORM_CHANNELS.includes(value as TransformChannel),
  );
  return [...new Set(channels)];
}

export function normalizeLiveParams(raw: unknown): readonly string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return [...new Set(raw.filter((value): value is string => typeof value === "string"))];
}

/** Restores the scene timeline settings; missing fields get defaults. A project saved before the
 *  loop setting existed looped. */
export function normalizeTimeline(raw: unknown): TimelineState {
  if (isRecord(raw) && isFiniteNumber(raw["duration"]) && raw["duration"] > 0) {
    return {
      duration: raw["duration"],
      fps: isFiniteNumber(raw["fps"]) && raw["fps"] > 0 ? raw["fps"] : DEFAULT_TIMELINE.fps,
      loop: raw["loop"] !== false,
    };
  }
  return DEFAULT_TIMELINE;
}

export function normalizeTracks(raw: unknown): readonly AnimationTrack[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const tracks: AnimationTrack[] = [];
  for (const value of raw) {
    if (isRecord(value) && typeof value["name"] === "string" && Array.isArray(value["keys"])) {
      const keys = value["keys"].filter(isKeyframe).map(normalizeKeyframe);
      tracks.push({ name: value["name"], keys });
    }
  }
  return tracks;
}

export function normalizeEvents(raw: unknown): readonly TimelineEvent[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const events: TimelineEvent[] = [];
  for (const value of raw) {
    if (!isRecord(value) || typeof value["id"] !== "string") {
      continue;
    }
    const time = value["time"];
    const action = normalizeSpawnAction(value);
    if (isFiniteNumber(time) && action !== undefined) {
      events.push({ ...action, id: value["id"], time });
    }
  }
  return events.sort((a, b) => a.time - b.time);
}

/**
 * Keeps only well-formed persisted reactions (a corrupt one is dropped, not fatal - and so is a play
 * without end or over distance, which no reaction may be, and one naming no particle event). One
 * saved before birth reactions existed names none and fires on deaths. Whether each source exists,
 * and cycles, are checked across the scene ({@link withValidReactions}).
 */
export function normalizeReactions(raw: unknown): readonly Reaction[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const reactions: Reaction[] = [];
  for (const value of raw) {
    if (!isRecord(value) || typeof value["id"] !== "string") {
      continue;
    }
    const source = value["source"];
    const on = value["on"] === undefined ? "death" : asParticleEventType(value["on"]);
    const action = normalizeSpawnAction(value);
    if (
      typeof source === "string" &&
      on !== undefined &&
      action !== undefined &&
      (action.kind === "burst" || (action.duration > 0 && action.over === undefined))
    ) {
      reactions.push({ ...action, id: value["id"], source, on });
    }
  }
  return reactions;
}

/** The spawn action a persisted event or reaction carries, if well-formed. A play of an unknown or
 *  missing basis emits over time. */
function normalizeSpawnAction(value: Record<string, unknown>): SpawnAction | undefined {
  if (value["kind"] === "burst" && isFiniteNumber(value["count"])) {
    return { kind: "burst", count: value["count"] };
  }
  if (
    value["kind"] === "play" &&
    isFiniteNumber(value["rate"]) &&
    isFiniteNumber(value["duration"])
  ) {
    const rateCurve = normalizeRateCurve(value["rateCurve"]);
    return {
      kind: "play",
      rate: value["rate"],
      duration: value["duration"],
      ...emissionBasisField(asEmissionBasis(value["over"]) ?? "time"),
      ...(rateCurve === undefined ? {} : { rateCurve }),
    };
  }
  return undefined;
}

/**
 * A well-formed persisted keyframe as the model holds it: a missing id backfilled, an unknown
 * curve dropped (so the key reads as linear).
 */
function normalizeKeyframe(key: {
  id?: unknown;
  ease?: unknown;
  time: number;
  value: number | number[];
}): Keyframe {
  const ease = asKeyEase(key.ease);
  return {
    id: typeof key.id === "string" ? key.id : nextIdentifier("key"),
    time: key.time,
    value: key.value,
    ...(ease !== undefined && ease !== "linear" ? { ease } : {}),
  };
}

/** A persisted keyframe is a finite `time` and a value that is a finite number or number array. */
function isKeyframe(raw: unknown): raw is { id?: unknown; time: number; value: number | number[] } {
  if (!isRecord(raw) || !isFiniteNumber(raw["time"])) {
    return false;
  }
  const value = raw["value"];
  return isFiniteNumber(value) || (Array.isArray(value) && value.every(isFiniteNumber));
}
