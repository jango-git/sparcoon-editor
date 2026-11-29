/**
 * The quality level the live preview plays at: the runtime's one level for every effect
 * (`fxSetQuality`), set from the viewport's Render tab. Not persisted, like the view mode: a
 * reload plays the effect as authored, at `"high"`. A rise rebuilds what the runtime builds only at
 * higher levels (see `qualityRaisedAbove`) on the next scene sync.
 */

import { type FXQualityLevel, fxSetQuality } from "sparcoon";

import { createSignal, type Signal } from "./primitives/signal";

export class PreviewQualityState {
  private readonly signal: Signal<FXQualityLevel> = createSignal<FXQualityLevel>("high");

  constructor() {
    fxSetQuality(this.signal.get());
  }

  public get level(): FXQualityLevel {
    return this.signal.get();
  }

  public setLevel(level: FXQualityLevel): void {
    fxSetQuality(level);
    this.signal.set(level);
  }

  public onChange(listener: (level: FXQualityLevel) => void): () => void {
    return this.signal.onChange(listener);
  }
}
