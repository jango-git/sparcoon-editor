/**
 * The asset decodes the preview's libraries are running, so a reader of the preview can wait until
 * every asset the document names is decoded and handed to the preview. A decode should end after
 * its result is handed over, and a failed decode ends too.
 */
export class AssetDecodes {
  private running = 0;
  private waiting: (() => void)[] = [];

  /** Counts one decode as running until the returned function is first called. */
  public begin(): () => void {
    this.running += 1;
    let ended = false;
    return () => {
      if (ended) {
        return;
      }
      ended = true;
      this.running -= 1;
      if (this.running === 0) {
        const waiting = this.waiting;
        this.waiting = [];
        for (const resolve of waiting) {
          resolve();
        }
      }
    };
  }

  /** Counts `decode` as running until it settles. */
  public track(decode: Promise<unknown>): void {
    const end = this.begin();
    void decode.then(end, end);
  }

  /** Resolves once no decode runs, the decodes started while it waits included. */
  public idle(): Promise<void> {
    if (this.running === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.waiting.push(resolve);
    });
  }
}
