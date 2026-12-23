/**
 * Plays the timeline from its start in fixed simulation steps instead of wall-clock time. The
 * timeline dispatcher fires the spawn events and drives the values exactly as in playback.
 */

import type { TransportStore } from "../model/transport";

/** The fixed simulation step, in seconds: the live loop's nominal rate. */
export const SIMULATION_STEP = 1 / 60;
/** Below this, a remaining interval is float noise rather than time left to simulate. */
const TIME_EPSILON = 1e-9;

export interface TimelineReplay<T> {
  readonly transport: TransportStore;
  /** Steps the simulation. */
  readonly advance: (seconds: number) => void;
  /** The timeline's length in seconds. */
  readonly duration: number;
  /**
   * Seconds of playback to stop at, ascending. Past the timeline's end a looping timeline goes into
   * its next laps, and another one holds its last frame while the particles live on.
   */
  readonly times: readonly number[];
  /** Called at each of `times`. */
  readonly take: () => T;
  /**
   * Called after every step with the share of the time replayed. The replay waits for a promise it
   * returns. Without it the whole replay runs in one task.
   */
  readonly onStep?: (share: number) => Promise<void> | undefined;
}

/** Replays to each of the times and returns what was taken there. The transport ends paused. */
export async function replayTimeline<T>(replay: TimelineReplay<T>): Promise<T[]> {
  const { transport, advance, duration, times, take, onStep } = replay;
  const end = times[times.length - 1] ?? 0;
  const taken: T[] = [];
  const drive = transport.takeOver();
  try {
    let now = 0;
    for (const time of times) {
      while (time - now > TIME_EPSILON) {
        const next = Math.min(time, now + SIMULATION_STEP);
        /* A seek reaches the end of the first lap itself, where an advance starts the next lap. */
        if (next <= duration + TIME_EPSILON) {
          drive.seek(next);
        } else {
          drive.advance(next - now);
        }
        advance(next - now);
        now = next;
        const wait = onStep?.(now / end);
        if (wait !== undefined) {
          await wait;
        }
      }
      taken.push(take());
    }
  } finally {
    drive.release();
  }
  return taken;
}
