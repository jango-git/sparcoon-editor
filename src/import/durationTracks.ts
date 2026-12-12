/**
 * Values that change over a system's duration, as the editor's Timeline Values: a named value
 * whose keys follow the curve through each loop of the system on the effect's timeline.
 */

import type { GraphBuilder, IdSource, InputValue } from "./graphBuilder";
import type { Curve, Scalar } from "./particleModel";
import { curveValueAt } from "./values";

/** Keys per loop of the system, enough for the curves these modules use. */
const KEYS_PER_LOOP = 16;
/** How far before the next loop the last key of a loop sits, so the next loop starts afresh. */
const LOOP_SEAM = 1e-3;

/** When a system plays on the effect's timeline. */
export interface SystemTimeline {
  readonly start: number;
  readonly duration: number;
  readonly looping: boolean;
  /** The timeline's end, past which no loop is laid out. */
  readonly end: number;
}

/** A track as a project file holds it: a Timeline Value's name and keys. */
export interface ImportedTrack {
  readonly name: string;
  readonly keys: readonly { readonly id: string; readonly time: number; readonly value: number }[];
}

/** Lays out the tracks of one emitter's Timeline Values. */
export class DurationTracks {
  private readonly tracks: ImportedTrack[] = [];

  constructor(
    private readonly timeline: SystemTimeline,
    private readonly nextId: IdSource,
  ) {}

  public get all(): readonly ImportedTrack[] {
    return this.tracks;
  }

  /**
   * `scalar` as it is when read: a curve over the system's duration as Timeline Values named
   * `name`, a range of two curves as two of them and a random between, named `key`. Anything else
   * is `undefined`, for the caller to read as it does without a timeline.
   */
  public value(
    builder: GraphBuilder,
    scalar: Scalar,
    name: string,
    key?: string,
  ): InputValue | undefined {
    if (scalar.kind === "curve") {
      return this.track(builder, scalar.curve, scalar.scale, name);
    }
    if (scalar.kind === "curveRange") {
      return builder.value("mix", {
        a: this.track(builder, scalar.min, scalar.scale, `${name}Min`),
        b: this.track(builder, scalar.max, scalar.scale, `${name}Max`),
        t: builder.random(0, 1, key),
      });
    }
    return undefined;
  }

  /** The lowest and highest value at one moment, for a node taking a range. */
  public range(
    builder: GraphBuilder,
    scalar: Scalar,
    name: string,
  ): readonly [InputValue, InputValue] | undefined {
    if (scalar.kind === "curve") {
      const value = this.track(builder, scalar.curve, scalar.scale, name);
      return [value, value];
    }
    if (scalar.kind === "curveRange") {
      return [
        this.track(builder, scalar.min, scalar.scale, `${name}Min`),
        this.track(builder, scalar.max, scalar.scale, `${name}Max`),
      ];
    }
    return undefined;
  }

  private track(builder: GraphBuilder, curve: Curve, scale: number, name: string): InputValue {
    const { start, duration, looping, end } = this.timeline;
    const loops = looping ? Math.max(1, Math.ceil((end - start) / Math.max(duration, 1e-3))) : 1;
    const keys: ImportedTrack["keys"][number][] = [];
    for (let loop = 0; loop < loops; loop += 1) {
      for (let index = 0; index <= KEYS_PER_LOOP; index += 1) {
        const fraction = index / KEYS_PER_LOOP;
        const seam = index === KEYS_PER_LOOP && loop < loops - 1 ? LOOP_SEAM : 0;
        keys.push({
          id: this.nextId("key"),
          time: start + (loop + fraction) * duration - seam,
          value: curveValueAt(curve, fraction) * scale,
        });
      }
    }
    if (!this.tracks.some((track) => track.name === name)) {
      this.tracks.push({ name, keys });
    }
    return builder.value(
      "timeline-value",
      {},
      { type: "float", name, value: keys[0]?.value ?? 0 },
      "out",
    );
  }
}
