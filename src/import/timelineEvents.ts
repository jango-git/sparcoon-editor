/**
 * The timeline events that play an imported system's emission: its bursts and its rates over time
 * and over distance, laid out over the system's duration and its repeats.
 */

import type { IdSource } from "./graphBuilder";
import type { Burst, ParticleSystem, Scalar } from "./particleModel";
import { curveData, scalarBounds, scalarMean } from "./values";

/** The frame rate of the imported timeline. */
export const TIMELINE_FPS = 30;

/** The timeline events that play `system`'s emission, its repeats laid out up to `end`. */
export function eventsOf(
  system: ParticleSystem,
  end: number,
  nextId: IdSource,
  notes: string[],
): unknown[] {
  const emission = system.emission;
  if (emission === undefined) {
    return [];
  }
  const delay = Math.max(0, scalarMean(system.main.startDelay));
  const looping = system.main.looping;
  const duration = system.main.duration;
  const events: unknown[] = [];
  const rate = emission.rateOverTime;
  if (!isNonPositive(rate)) {
    if (looping || rate.kind !== "curve") {
      if (rate.kind === "curve" || rate.kind === "curveRange") {
        notes.push(
          looping
            ? "Rate over Time: a curve on a looping system read as its mean"
            : "Rate over Time: a random curve read as its mean",
        );
      }
      events.push({
        id: nextId("event"),
        kind: "play",
        time: delay,
        rate: Math.max(0, scalarMean(rate)),
        duration: looping ? 0 : duration,
      });
    } else {
      const [, peak] = scalarBounds(rate);
      const curve = curveData(rate.curve, rate.scale / Math.max(peak, 1e-6));
      events.push({
        id: nextId("event"),
        kind: "play",
        time: delay,
        rate: Math.max(0, peak),
        duration,
        rateCurve: { ...curve, min: 0, max: 1 },
      });
    }
  }
  const distanceRate = emission.rateOverDistance;
  if (!isNonPositive(distanceRate)) {
    events.push({
      id: nextId("event"),
      kind: "play",
      time: delay,
      rate: Math.max(0, scalarMean(distanceRate)),
      duration: looping ? 0 : duration,
      over: "distance",
    });
  }
  const loops = looping ? Math.max(1, Math.ceil((end - delay) / Math.max(duration, 1e-3))) : 1;
  for (let loop = 0; loop < loops; loop += 1) {
    for (const burst of emission.bursts) {
      const count = burstCount(burst);
      for (const time of count > 0 ? burstTimes(burst, duration, end) : []) {
        const at = delay + loop * duration + time;
        if (at <= end) {
          events.push({ id: nextId("event"), kind: "burst", time: at, count });
        }
      }
    }
  }
  if (emission.bursts.some((burst) => burst.probability < 1)) {
    notes.push("Bursts: a probability below 1 read as fewer particles each time");
  }
  return events;
}

/** When `burst`'s cycles fire within a system of `duration`, each at most `end`. */
function burstTimes(burst: Burst, duration: number, end: number): number[] {
  const interval = Math.max(burst.interval, 1 / TIMELINE_FPS);
  const cycles =
    burst.cycles === 0 ? Math.floor(Math.max(duration, end) / interval) + 1 : burst.cycles;
  const times: number[] = [];
  for (let cycle = 0; cycle < cycles; cycle += 1) {
    const time = burst.time + cycle * interval;
    if (time > Math.max(duration, 0) + 1e-6) {
      break;
    }
    times.push(time);
  }
  return times;
}

/** The particles `burst` releases each time, its probability read as fewer of them. */
export function burstCount(burst: Burst): number {
  return Math.max(0, Math.round(scalarMean(burst.count) * Math.min(1, burst.probability)));
}

/** Whether `system` emits particles over time. */
export function emitsOverTime(system: ParticleSystem): boolean {
  return system.emission !== undefined && !isNonPositive(system.emission.rateOverTime);
}

/** Whether `scalar` is 0 or below wherever it is read. */
export function isNonPositive(scalar: Scalar): boolean {
  const [low, high] = scalarBounds(scalar);
  return low <= 0 && high <= 0;
}
