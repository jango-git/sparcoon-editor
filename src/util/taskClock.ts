/** Lets a long computation on the main thread report its progress, be stopped and let the page draw. */

export interface TaskProgress {
  /** Stops the task, which then rejects with the signal's reason. */
  readonly signal?: AbortSignal | undefined;
  /** Called now and then with the share of the task done, `0..1`. */
  readonly onProgress?: ((done: number) => void) | undefined;
}

/** `progress` for the part of a task between the shares `from` and `to` of it. */
export function progressPart(
  { signal, onProgress }: TaskProgress,
  from: number,
  to: number,
): TaskProgress {
  return { signal, onProgress: (done) => onProgress?.(from + done * (to - from)) };
}

/** How long a task runs before the page gets its turn, in milliseconds, unless it says otherwise. */
const TASK_SLICE = 40;

export class TaskClock {
  private last = performance.now();

  constructor(
    private readonly progress: TaskProgress,
    private readonly slice = TASK_SLICE,
  ) {}

  /**
   * Once a slice has run, reports `done` and gives the page its turn. Waiting for the promise throws
   * when the task was stopped meanwhile. Returns nothing while the slice runs on.
   */
  public tick(done: number): Promise<void> | undefined {
    return performance.now() - this.last < this.slice ? undefined : this.yieldTurn(done);
  }

  private async yieldTurn(done: number): Promise<void> {
    this.progress.onProgress?.(done);
    await new Promise((resolve) => setTimeout(resolve, 0));
    this.progress.signal?.throwIfAborted();
    this.last = performance.now();
  }
}
