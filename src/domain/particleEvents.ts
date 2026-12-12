/**
 * The particle events a reaction fires on, as the runtime names them: a birth, a death, or a
 * signal of the source's update, by its name.
 */

import type { FXParticleEventType } from "sparcoon";
import { FX_PARTICLE_EVENT_KINDS } from "sparcoon/editor";

import type { EmitterDoc } from "../model/editorState";
import { graphSignals } from "./sinkMeta";

/** The kind of a particle event: a birth, a death or a signal. */
export type ParticleEventKind = "birth" | "death" | "signal";

export function particleEventKind(on: FXParticleEventType): ParticleEventKind {
  return typeof on === "string" ? on : "signal";
}

/** A text equal for two equal events: the kind, or `signal:<name>`. */
export function particleEventKey(on: FXParticleEventType): string {
  return typeof on === "string" ? on : `signal:${on.signal}`;
}

/** Whether `first` and `second` are the same event. */
export function sameParticleEvent(
  first: FXParticleEventType,
  second: FXParticleEventType,
): boolean {
  return particleEventKey(first) === particleEventKey(second);
}

/** The events a reaction on `source` can fire on: a birth, a death, and each signal it declares. */
export function particleEventsOf(source: EmitterDoc | undefined): readonly FXParticleEventType[] {
  const signals = source === undefined ? [] : graphSignals(source.behaviorGraph);
  return [...FX_PARTICLE_EVENT_KINDS, ...signals.map((signal) => ({ signal }))];
}
