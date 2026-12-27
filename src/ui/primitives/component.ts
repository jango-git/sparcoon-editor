/**
 * The shared contract every UI primitive/component honours, ending the class-vs-factory split
 * and the missing-teardown leak (body-appended popovers + window listeners outliving their owner).
 */

export interface UiComponent {
  readonly element: HTMLElement;
  /** Releases listeners, open popovers and child components; safe to call more than once. */
  dispose(): void;
}

export interface ValueComponent<TValue> extends UiComponent {
  /** Re-syncs the shown value from model state (undo / redo) without firing onChange. */
  setValue(value: TValue): void;
}
