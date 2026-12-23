/**
 * Gives a sprite sheet job the preview to itself: one job at a time, at the bake's quality, until an
 * edit of the effect ends it. The jobs replay the timeline and shoot the frames the settings ask for.
 */

import type { FXQualityLevel } from "sparcoon";
import type { Object3D, PerspectiveCamera } from "three";
import { Vector3 } from "three";

import { type SpriteSheetSettings, spriteSheetTimes } from "../domain/spriteSheet";
import { onEffectChange } from "../model/effectChange";
import { VFX_ENTITY } from "../model/entity";
import { SpriteSheetBakeError } from "../model/spriteSheetBake";
import type { Store } from "../model/store";
import type { TransportStore } from "../model/transport";
import { TaskClock, type TaskProgress } from "../util/taskClock";
import type { HeldViewport, SceneCoordinator } from "./sceneCoordinator";
import type { SceneEmitters } from "./sceneEmitters";
import { type PreviewWork, settlePreview } from "./settle";
import { replayTimeline, SIMULATION_STEP } from "./timelineReplay";

export interface PreviewTakeoverDependencies {
  readonly store: Store;
  readonly transport: TransportStore;
  readonly coordinator: Pick<SceneCoordinator, "advance" | "holdViewport">;
  /** The quality level the preview plays at. */
  readonly quality: {
    readonly level: FXQualityLevel;
    setLevel(level: FXQualityLevel): void;
  };
  readonly work: PreviewWork;
  /** The live viewport objects of the effect. */
  readonly objects: Pick<SceneEmitters, "entityObject" | "objectsOf">;
}

/** What a frame is shot with. */
export interface FrameSet {
  readonly viewport: HeldViewport;
  readonly leftOut: readonly Object3D[];
  /** Where the effect stands in the world. */
  readonly origin: Vector3;
}

export interface Footage<T> {
  /** What was taken of each frame, in order. */
  readonly frames: readonly T[];
  /** The camera as the last frame left it. */
  readonly camera: PerspectiveCamera;
  readonly origin: Vector3;
}

const BAKE_QUALITY: FXQualityLevel = "high";

export class PreviewTakeover {
  private running = false;

  constructor(private readonly dependencies: PreviewTakeoverDependencies) {}

  /** Runs `work`, which stops with the signal it is given. Rejects while another job runs. */
  public async run<T>(
    work: (signal: AbortSignal) => Promise<T>,
    signal: AbortSignal | undefined,
  ): Promise<T> {
    if (this.running) {
      throw new SpriteSheetBakeError("busy");
    }
    this.running = true;
    const stop = new AbortController();
    const forwardStop = (): void => stop.abort(signal?.reason);
    signal?.addEventListener("abort", forwardStop);
    /* An edit rebuilds what is being shot. */
    const stopListening = onEffectChange(this.dependencies.store, () =>
      stop.abort(new SpriteSheetBakeError("edited")),
    );
    const restorePreview = this.prepare();
    try {
      return await work(stop.signal);
    } finally {
      restorePreview();
      stopListening();
      signal?.removeEventListener("abort", forwardStop);
      this.running = false;
    }
  }

  /**
   * Replays the timeline from the bake's camera, drawn `height` pixels tall, and calls `take` at
   * each frame of `settings`.
   */
  public async shootFrames<T>(
    settings: SpriteSheetSettings,
    height: number,
    progress: TaskProgress,
    take: (set: FrameSet) => T,
  ): Promise<Footage<T>> {
    const { store, transport, coordinator, work, objects } = this.dependencies;
    await settlePreview(work, progress.signal);

    const { duration } = store.getSource().timeline;
    const leftOut = objects.objectsOf(settings.leftOut);
    transport.stop();
    const origin =
      objects.entityObject(VFX_ENTITY)?.getWorldPosition(new Vector3()) ?? new Vector3();
    const clock = new TaskClock(progress);
    const viewport = coordinator.holdViewport(settings.camera, height);
    try {
      const frames = await replayTimeline({
        transport,
        advance: (seconds) => coordinator.advance(seconds),
        duration,
        times: spriteSheetTimes(settings, SIMULATION_STEP),
        take: () => take({ viewport, leftOut, origin }),
        onStep: (done) => clock.tick(done),
      });
      return { frames, camera: viewport.camera.clone(), origin };
    } finally {
      viewport.release();
    }
  }

  /** Raises the quality to the bake's. The returned function lowers it back and rewinds playback. */
  private prepare(): () => void {
    const { transport, quality } = this.dependencies;
    const { level } = quality;
    const wasPlaying = transport.isPlaying();
    if (level !== BAKE_QUALITY) {
      quality.setLevel(BAKE_QUALITY);
    }
    return () => {
      if (level !== BAKE_QUALITY) {
        quality.setLevel(level);
      }
      transport.stop();
      if (wasPlaying) {
        transport.play();
      }
    };
  }
}
