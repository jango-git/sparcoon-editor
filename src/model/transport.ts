/** Playhead position and play state. Not part of the document or history. */

import { Ferrsign0 } from "ferrsign";

export type TransportListener = () => void;

/** Moves the playhead of a transport taken over by {@link TransportStore.takeOver}. */
export interface TransportDrive {
  /** Moves the playhead to `time`, clamped to `[0, duration]`. */
  seek(time: number): void;
  /** Plays on by `seconds`, into the next lap of a looping timeline. */
  advance(seconds: number): void;
  /** Gives playback back, paused where it is. */
  release(): void;
}

export class TransportStore {
  private time = 0;
  private playing = false;
  /** Taken over: playing, but only the drive moves the playhead. */
  private driven = false;
  private laps = 0;
  private frameHandle: number | undefined = undefined;
  private lastTimestamp: number | undefined = undefined;
  private restartOnRebuildFlag = true;
  private readonly changed = new Ferrsign0();

  /**
   * @param duration Timeline length in seconds, read every tick.
   * @param infinite True while an infinite play event exists, which parks the caret at the last
   * frame.
   * @param loops False plays once and parks the caret at the last frame.
   */
  constructor(
    private readonly duration: () => number,
    private readonly infinite: () => boolean = () => false,
    private readonly loops: () => boolean = () => true,
  ) {
    // A hidden tab throttles rAF, so the next tick would see a huge gap and jump the playhead.
    // Ticking halts while hidden and restarts with a fresh timestamp.
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
  }

  /** Whether a structural rebuild should restart the timeline (rewind to 0). Editor preference. */
  public get restartOnRebuild(): boolean {
    return this.restartOnRebuildFlag;
  }

  /** Whether something has taken playback over. */
  public get isDriven(): boolean {
    return this.driven;
  }

  /** Whether the timeline is currently infinite (drives the caret colour + park-at-end behaviour). */
  public isInfinite(): boolean {
    return this.infinite();
  }

  public setRestartOnRebuild(value: boolean): void {
    this.restartOnRebuildFlag = value;
  }

  /** The playhead position in seconds, always within `[0, duration]`. */
  public getTime(): number {
    return this.time;
  }

  public isPlaying(): boolean {
    return this.playing;
  }

  /**
   * How many times playback has looped back to the start. The playhead moves back both on a loop
   * and on a seek; only this tells a listener which one it was.
   */
  public getLap(): number {
    return this.laps;
  }

  public play(): void {
    if (this.playing || this.driven) {
      return;
    }
    this.playing = true;
    this.lastTimestamp = undefined;
    this.frameHandle = requestAnimationFrame((timestamp) => this.tick(timestamp));
    this.notify();
  }

  /**
   * Rewinds and plays with no clock: the playhead stands until the returned drive moves it. Until
   * the drive is released, playing, pausing, stopping and seeking do nothing here.
   * @throws When playback is taken over already.
   */
  public takeOver(): TransportDrive {
    if (this.driven) {
      throw new Error("TransportStore.takeOver: playback is taken over already");
    }
    this.stop();
    this.driven = true;
    this.playing = true;
    this.notify();
    return {
      seek: (time) => this.moveTo(time),
      advance: (seconds) => this.advance(seconds),
      release: (): void => {
        this.driven = false;
        this.pause();
      },
    };
  }

  public pause(): void {
    if (!this.playing || this.driven) {
      return;
    }
    this.stopTicking();
    this.notify();
  }

  public stop(): void {
    if (this.driven) {
      return;
    }
    const wasPlaying = this.playing;
    this.stopTicking();
    const changed = this.time !== 0;
    this.time = 0;
    if (wasPlaying || changed) {
      this.notify();
    }
  }

  /**
   * Rewinds to the start, preserving play state (still playing keeps playing, from 0). Used on a
   * structural rebuild so live editing replays the effect without interrupting playback.
   */
  public restart(): void {
    const wasPlaying = this.playing;
    // stop() rewinds to 0 and (while stopped) lets listeners clear live particles; if we were
    // playing, resume immediately so the effect replays from the top without a gap.
    this.stop();
    if (wasPlaying) {
      this.play();
    }
  }

  /** Moves the playhead to `time`, clamped to `[0, duration]`. Does not change play state. */
  public seek(time: number): void {
    if (!this.driven) {
      this.moveTo(time);
    }
  }

  /** Subscribes to playhead/state changes; returns an unsubscribe. */
  public subscribe(listener: TransportListener): () => void {
    return this.changed.on(listener);
  }

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden) {
      if (this.frameHandle !== undefined) {
        cancelAnimationFrame(this.frameHandle);
        this.frameHandle = undefined;
      }
      return;
    }
    if (this.playing && !this.driven && this.frameHandle === undefined) {
      this.lastTimestamp = undefined;
      this.frameHandle = requestAnimationFrame((timestamp) => this.tick(timestamp));
    }
  };

  private tick(timestamp: number): void {
    if (!this.playing) {
      return;
    }
    const previous = this.lastTimestamp ?? timestamp;
    this.lastTimestamp = timestamp;
    this.advance((timestamp - previous) / 1000);
    this.frameHandle = requestAnimationFrame((next) => this.tick(next));
  }

  private moveTo(time: number): void {
    const clamped = clamp(time, 0, Math.max(0, this.duration()));
    if (clamped === this.time) {
      return;
    }
    this.time = clamped;
    this.notify();
  }

  /**
   * Plays on by `seconds`: a looping timeline wraps into its next lap, and an infinite or
   * once-through one holds its last frame.
   */
  private advance(seconds: number): void {
    const duration = this.duration();
    if (duration > 0) {
      // An infinite or once-through timeline parks the caret at the last frame while the sim
      // (gated on isPlaying, not the caret) keeps running past it; otherwise loop back to the start.
      const next = this.time + seconds;
      if (this.infinite() || !this.loops()) {
        this.time = Math.min(next, duration);
      } else {
        if (next >= duration) {
          this.laps += 1;
        }
        this.time = next % duration;
      }
    }
    this.notify();
  }

  private stopTicking(): void {
    this.playing = false;
    this.lastTimestamp = undefined;
    if (this.frameHandle !== undefined) {
      cancelAnimationFrame(this.frameHandle);
      this.frameHandle = undefined;
    }
  }

  private notify(): void {
    this.changed.emit();
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}
