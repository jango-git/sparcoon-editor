/**
 * The sprite sheet screen while it is open: the project's bake settings and the last bake. The
 * settings are the document's, saved and undoable. The bake outlives a change of them or of the effect,
 * marked stale until it is undone.
 */

import { Ferrsign0 } from "ferrsign";

import { isSameShot, type SpriteSheetSettings } from "../domain/spriteSheet";
import { isSameView, type ViewportView } from "../domain/viewportView";
import type { TaskProgress } from "../util/taskClock";
import { BakeRun } from "./bakeRun";
import type { SourceState } from "./editorState";
import { isSameEffect } from "./effectChange";
import { ProjectSpriteSheet } from "./projectSpriteSheet";
import {
  type BakeSpriteSheet,
  type FitBakeCamera,
  SpriteSheetBakeError,
  type SpriteSheetBakeProblem,
} from "./spriteSheetBake";
import { BakedSpriteSheet, type SpriteSheetOutput } from "./spriteSheetOutput";
import type { Store } from "./store";

export interface SpriteSheetState {
  readonly settings: SpriteSheetSettings;
  /** What the last bake gives. Absent before one and while the camera is not the bake's. */
  readonly baked: SpriteSheetOutput | undefined;
  /** Whether the settings ask for another shot than `baked`, or the effect has changed since. */
  readonly isStale: boolean;
  /** The job under way, and the share of it done, `0..1`. */
  readonly job: { readonly kind: SpriteSheetJob; readonly progress: number } | undefined;
  /** Why the last job gave nothing. */
  readonly failure: SpriteSheetBakeProblem | "failed" | undefined;
}

/** What the screen can be busy with: a bake, or fitting the camera to the effect. */
export type SpriteSheetJob = "bake" | "fit";

const NOTHING_BAKED = { baked: undefined, isStale: false } as const;
const IDLE = { job: undefined, failure: undefined } as const;

interface LastBake {
  readonly sheet: BakedSpriteSheet;
  /** The project as it was baked. */
  readonly source: SourceState;
  /** What the sheet gave under the last settings that asked for its shot. */
  output: SpriteSheetOutput;
}

export class SpriteSheetSession {
  private current: SpriteSheetState | undefined;
  private lastBake: LastBake | undefined;
  private readonly project: ProjectSpriteSheet;
  private readonly bakeRun = new BakeRun();
  /** Whether a gesture has changed the settings and made no undo step of it yet. */
  private isGesture = false;
  private readonly changed = new Ferrsign0();

  constructor(
    private readonly store: Store,
    private readonly viewportView: () => ViewportView,
    private readonly bake: BakeSpriteSheet,
    private readonly fit: FitBakeCamera,
  ) {
    this.project = new ProjectSpriteSheet(store, viewportView);
    store.events.sourceViewChanged.on(() => this.followProject());
    store.events.sourceStructureChanged.on(() => this.followProject());
  }

  /** The state while the screen is open. */
  public get(): SpriteSheetState | undefined {
    return this.current;
  }

  public open(): void {
    this.current = { ...NOTHING_BAKED, ...IDLE, settings: this.project.get() };
    this.changed.emit();
  }

  public close(): void {
    this.endGesture();
    this.bakeRun.stop();
    this.lastBake = undefined;
    if (this.current !== undefined) {
      this.current = undefined;
      this.changed.emit();
    }
  }

  /** Changes the settings in the project. An unsound change is left out. */
  public setSettings(patch: Partial<SpriteSheetSettings>): void {
    this.change(patch, false);
  }

  /** Changes the settings as a step of a gesture. {@link endGesture} or {@link setSettings} ends it. */
  public setSettingsLive(patch: Partial<SpriteSheetSettings>): void {
    this.change(patch, true);
  }

  /** Makes one undo step of what a gesture has changed. */
  public endGesture(): void {
    if (this.isGesture) {
      this.setSettings({});
    }
  }

  /** Returns the settings to the defaults, all but the camera. */
  public reset(): void {
    const { camera } = this.project.get();
    this.setSettings({ ...this.project.defaults(), camera });
  }

  /** Takes the bake's camera from the viewport. */
  public takeViewportView(): void {
    this.setSettings({ camera: this.viewportView() });
  }

  /** Moves the camera to see the whole effect from the side it looks from. */
  public async fitCamera(): Promise<void> {
    const camera = await this.runJob("fit", this.fit);
    if (camera !== undefined) {
      this.update(IDLE);
      this.setSettings({ camera });
    }
  }

  /** Bakes the settings, saving them in the project if they are not yet. Returns whether that gave a
   *  sheet. */
  public async run(): Promise<boolean> {
    if (this.current !== undefined) {
      this.project.saved();
    }
    const bake = await this.runJob("bake", this.bake);
    if (bake === undefined || this.current === undefined) {
      return false;
    }
    const sheet = new BakedSpriteSheet(bake);
    this.lastBake = {
      sheet,
      source: this.store.getSource(),
      output: sheet.output(this.current.settings),
    };
    this.update({ ...IDLE, ...this.shownBake(this.current.settings) });
    return true;
  }

  public stop(): void {
    this.bakeRun.stop();
    this.update({ job: undefined });
  }

  public subscribe(listener: () => void): () => void {
    return this.changed.on(listener);
  }

  /** Runs `job` on the settings and returns what it gives, or `undefined` once it failed or was
   *  stopped. */
  private async runJob<T>(
    kind: SpriteSheetJob,
    job: (settings: SpriteSheetSettings, progress: TaskProgress) => Promise<T>,
  ): Promise<T | undefined> {
    if (this.current === undefined) {
      return undefined;
    }
    this.endGesture();
    const { settings } = this.current;
    const outcome = await this.bakeRun.start(
      (progress) => job(settings, progress),
      (progress) => this.update({ ...IDLE, job: { kind, progress } }),
    );
    if (outcome.kind === "failed") {
      this.update({ ...IDLE, failure: this.failureOf(outcome.error) });
    }
    return outcome.kind === "done" ? outcome.value : undefined;
  }

  private change(patch: Partial<SpriteSheetSettings>, live: boolean): void {
    if (this.current === undefined) {
      return;
    }
    if (this.project.change(patch, live) === undefined) {
      this.isGesture = live;
    } else {
      this.changed.emit();
    }
  }

  /** Shows the project as it is now. Settings for another shot stop a job under way. */
  private followProject(): void {
    if (this.current === undefined) {
      return;
    }
    const settings = this.project.get();
    const isOtherShot = !isSameShot(settings, this.current.settings);
    if (isOtherShot) {
      this.bakeRun.stop();
    }
    this.update({ settings, ...(isOtherShot ? IDLE : {}), ...this.shownBake(settings) });
  }

  /** What there is to show of the last bake under `settings` and the effect as it is now. */
  private shownBake(settings: SpriteSheetSettings): Pick<SpriteSheetState, "baked" | "isStale"> {
    const { lastBake } = this;
    if (lastBake === undefined) {
      return NOTHING_BAKED;
    }
    const { sheet, source, output } = lastBake;
    if (isSameShot(output.settings, settings) && isSameEffect(source, this.store.getSource())) {
      if (output.settings !== settings) {
        lastBake.output = sheet.output(settings);
      }
      return { baked: lastBake.output, isStale: false };
    }
    return isSameView(output.settings.camera, settings.camera)
      ? { baked: output, isStale: true }
      : NOTHING_BAKED;
  }

  private failureOf(error: unknown): SpriteSheetBakeProblem | "failed" {
    if (error instanceof SpriteSheetBakeError) {
      return error.problem;
    }
    console.warn("SpriteSheetSession: the bake failed", error);
    return "failed";
  }

  private update(patch: Partial<SpriteSheetState>): void {
    if (this.current !== undefined) {
      this.current = { ...this.current, ...patch };
      this.changed.emit();
    }
  }
}
