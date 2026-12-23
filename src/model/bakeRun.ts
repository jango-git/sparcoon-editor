/** Runs the long jobs of a bake screen, one at a time: a new one, or a stop, drops the one under way. */

import type { TaskProgress } from "../util/taskClock";

export type BakeOutcome<T> =
  | { readonly kind: "done"; readonly value: T }
  | { readonly kind: "failed"; readonly error: unknown }
  /** Stopped, or replaced by a later job, which owns the state now. */
  | { readonly kind: "stopped" };

export class BakeRun {
  private running: AbortController | undefined;
  /** Ends with the last job started, a stopped one included. */
  private settled: Promise<unknown> = Promise.resolve();

  public get active(): boolean {
    return this.running !== undefined;
  }

  /**
   * Runs `job` once a job stopped before it has let go of what it held.
   * @param onProgress Called with the share of the job done, `0..1`, while it is under way.
   */
  public async start<T>(
    job: (progress: TaskProgress) => Promise<T>,
    onProgress: (progress: number) => void,
  ): Promise<BakeOutcome<T>> {
    this.stop();
    const controller = new AbortController();
    const isCurrent = (): boolean => this.running === controller;
    this.running = controller;
    onProgress(0);
    const work = this.settled.then(() => {
      controller.signal.throwIfAborted();
      return job({
        signal: controller.signal,
        onProgress: (progress) => {
          if (isCurrent()) {
            onProgress(progress);
          }
        },
      });
    });
    this.settled = work.catch(() => undefined);
    try {
      const value = await work;
      return isCurrent() ? { kind: "done", value } : { kind: "stopped" };
    } catch (error) {
      return isCurrent() ? { kind: "failed", error } : { kind: "stopped" };
    } finally {
      if (isCurrent()) {
        this.running = undefined;
      }
    }
  }

  public stop(): void {
    this.running?.abort();
    this.running = undefined;
  }
}
