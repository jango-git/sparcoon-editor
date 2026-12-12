/**
 * The timeline's right-hand inspector: renders whatever the current selection needs. Pure over its
 * {@link InspectorContext}; the panel calls it on every selection change.
 */

import type { FXEmissionBasis, FXParticleEventType } from "sparcoon";
import { asEmissionBasis, FX_EMISSION_BASES } from "sparcoon/editor";

import {
  particleEventKey,
  type ParticleEventKind,
  particleEventKind,
  particleEventsOf,
  sameParticleEvent,
} from "../../domain/particleEvents";
import { reactionSourceCandidates } from "../../domain/reactions";
import type { FXCurveData } from "../../engine/core/nodes/FXParamSpec";
import { t, type TKey } from "../../i18n";
import {
  DEFAULT_PLAY_DURATION,
  moveTrackKeyframes,
  moveTransformKeyframes,
  removeEvent,
  removeKeyframe,
  removeReaction,
  removeTransformKeyframe,
  setKeyframeEase,
  setKeyframeValue,
  setTransformKeyframeEase,
  setTransformKeyframeValue,
  type SpawnActionPatch,
  updateEvent,
  updateReaction,
} from "../../model/commands";
import {
  type EmitterDoc,
  NO_RATE_CURVE,
  type Reaction,
  type SpawnAction,
} from "../../model/editorState";
import { frameOf, timeOfFrame } from "../../model/frames";
import type { Store } from "../../model/store";
import { CurveEditor } from "../components/curveEditor";
import { createSwitchControl } from "../components/switchControl";
import { clearChildren, createElement } from "../dom";
import { field } from "../primitives/field";
import { reactionTitle } from "./timelineFormat";
import {
  channelValueEditor,
  dropdownField,
  durationField,
  easeField,
  inspectorField,
  inspectorHint,
  inspectorRemove,
  inspectorTitle,
  valueEditor,
} from "./timelineInspectorFields";
import { emitterIdOf, findEvent, findKeyframe, findTransformKey } from "./timelineQueries";
import { CHANNEL_LABEL } from "./timelineRows";
import type { ItemRef } from "./timelineTypes";

/** Inspector "Frame" field: whole frames, clamped at the timeline start. */
const FRAME_OPTIONS = { min: 0, step: 1, precision: 0 } as const;

export interface InspectorContext {
  readonly inspector: HTMLElement;
  readonly store: Store;
  readonly fps: () => number;
  /** Removes every selected item, then clears the selection (the multi-select bulk action). */
  readonly removeSelected: () => void;
  readonly rateCurves: InspectorRateCurves;
}

/**
 * The rate curve editor of the inspector, kept while the inspector rebuilds for the same event or
 * reaction, so the anchor selected in it stays selected after an edit.
 */
export class InspectorRateCurves {
  private shown: { readonly itemId: string; readonly editor: CurveEditor } | undefined;
  private commit: SpawnActionCommit | undefined;
  private render = 0;
  private shownInRender = -1;

  /** Runs `render`, then disposes the kept editor if `render` did not show it. */
  public during(render: () => void): void {
    this.render += 1;
    try {
      render();
    } finally {
      if (this.shownInRender !== this.render) {
        this.shown?.editor.dispose();
        this.shown = undefined;
      }
    }
  }

  /** The editor for item `itemId` showing `curve`, its edits committed through `commit`. */
  public editorFor(itemId: string, curve: FXCurveData, commit: SpawnActionCommit): CurveEditor {
    this.commit = commit;
    this.shownInRender = this.render;
    if (this.shown?.itemId === itemId) {
      this.shown.editor.setValue(curve);
      return this.shown.editor;
    }
    this.shown?.editor.dispose();
    const editor = new CurveEditor({
      value: curve,
      onChange: (next): void => this.commit?.({ rateCurve: next }, false),
      lowestValue: 0,
    });
    this.shown = { itemId, editor };
    return editor;
  }
}

/** The event or reaction whose spawn action the inspector shows, and the kept rate curve editor. */
interface RateCurveSlot {
  readonly itemId: string;
  readonly editors: InspectorRateCurves;
}

/** Renders the inspector for the current selection: 0 = hint, >1 = count + remove, 1 = item editor. */
export function renderTimelineInspector(
  selection: ReadonlySet<string>,
  refByKey: ReadonlyMap<string, ItemRef>,
  ctx: InspectorContext,
): void {
  ctx.rateCurves.during(() => renderSelection(selection, refByKey, ctx));
}

function renderSelection(
  selection: ReadonlySet<string>,
  refByKey: ReadonlyMap<string, ItemRef>,
  ctx: InspectorContext,
): void {
  clearChildren(ctx.inspector);
  const keys = [...selection];
  if (keys.length === 0) {
    ctx.inspector.append(inspectorHint(t("timeline.selectHint")));
    return;
  }
  if (keys.length > 1) {
    ctx.inspector.append(
      inspectorTitle(t("timeline.selected", { count: keys.length })),
      inspectorRemove(ctx.removeSelected, t("timeline.removeItemTip")),
    );
    return;
  }
  const [key] = keys;
  if (key === undefined) {
    ctx.inspector.append(inspectorHint("-"));
    return;
  }
  const ref = refByKey.get(key);
  if (ref === undefined) {
    ctx.inspector.append(inspectorHint("-"));
    return;
  }
  if (ref.kind === "event") {
    renderEventInspector(ref, ctx);
  } else if (ref.kind === "transformKey") {
    renderTransformKeyframeInspector(ref, ctx);
  } else {
    renderKeyframeInspector(ref, ctx);
  }
}

function renderEventInspector(ref: ItemRef, ctx: InspectorContext): void {
  const { inspector, store, fps } = ctx;
  const emitterId = emitterIdOf(ref);
  const event = emitterId === undefined ? undefined : findEvent(store, emitterId, ref.id);
  if (emitterId === undefined || event === undefined) {
    inspector.append(inspectorHint("-"));
    return;
  }
  inspector.append(
    inspectorTitle(event.kind === "burst" ? t("timeline.burst") : t("timeline.play")),
  );
  inspector.append(
    inspectorField(
      t("field.frame"),
      frameOf(event.time, fps()),
      FRAME_OPTIONS,
      (frame) => updateEvent(store, emitterId, ref.id, { time: timeOfFrame(frame, fps()) }),
      t("timeline.frameTip"),
      (frame) => updateEvent(store, emitterId, ref.id, { time: timeOfFrame(frame, fps()) }, true),
    ),
  );
  inspector.append(
    ...spawnActionFields(
      event,
      (patch, live) => updateEvent(store, emitterId, ref.id, patch, live),
      { kind: "event", commitBasis: (over) => updateEvent(store, emitterId, ref.id, { over }) },
      { itemId: ref.id, editors: ctx.rateCurves },
    ),
  );
  inspector.append(
    inspectorRemove(() => removeEvent(store, emitterId, ref.id), t("timeline.removeItemTip")),
  );
}

function renderKeyframeInspector(ref: ItemRef, ctx: InspectorContext): void {
  const { inspector, store, fps } = ctx;
  const found = findKeyframe(store, ref.entity, ref.id);
  if (found === undefined) {
    inspector.append(inspectorHint("-"));
    return;
  }
  inspector.append(inspectorTitle(found.track));
  inspector.append(
    inspectorField(
      t("field.frame"),
      frameOf(found.key.time, fps()),
      FRAME_OPTIONS,
      (frame) =>
        moveTrackKeyframes(store, ref.entity, [{ id: ref.id, time: timeOfFrame(frame, fps()) }]),
      t("timeline.frameTip"),
      (frame) =>
        moveTrackKeyframes(
          store,
          ref.entity,
          [{ id: ref.id, time: timeOfFrame(frame, fps()) }],
          true,
        ),
    ),
  );
  inspector.append(
    valueEditor(
      found.key.value,
      (value) => setKeyframeValue(store, ref.entity, ref.id, value),
      t("timeline.valueTip"),
      (value) => setKeyframeValue(store, ref.entity, ref.id, value, true),
    ),
  );
  inspector.append(
    easeField(found.key.ease, (ease) => setKeyframeEase(store, ref.entity, ref.id, ease)),
  );
  inspector.append(
    inspectorRemove(() => removeKeyframe(store, ref.entity, ref.id), t("timeline.removeItemTip")),
  );
}

/** The inspector for a transform keyframe: frame, value (rotation as Euler degrees), and remove. */
function renderTransformKeyframeInspector(ref: ItemRef, ctx: InspectorContext): void {
  const { inspector, store, fps } = ctx;
  const channel = ref.channel;
  const found = channel === undefined ? undefined : findTransformKey(store, ref.entity, ref.id);
  if (channel === undefined || found === undefined) {
    inspector.append(inspectorHint("-"));
    return;
  }
  inspector.append(inspectorTitle(t(CHANNEL_LABEL[channel])));
  inspector.append(
    inspectorField(
      t("field.frame"),
      frameOf(found.key.time, fps()),
      FRAME_OPTIONS,
      (frame) =>
        moveTransformKeyframes(store, ref.entity, [
          { id: ref.id, time: timeOfFrame(frame, fps()) },
        ]),
      t("timeline.frameTip"),
      (frame) =>
        moveTransformKeyframes(
          store,
          ref.entity,
          [{ id: ref.id, time: timeOfFrame(frame, fps()) }],
          true,
        ),
    ),
  );
  inspector.append(
    channelValueEditor(
      channel,
      found.key.value,
      (value) => setTransformKeyframeValue(store, ref.entity, ref.id, value),
      t("timeline.valueTip"),
      (value) => setTransformKeyframeValue(store, ref.entity, ref.id, value, true),
    ),
  );
  inspector.append(
    easeField(found.key.ease, (ease) => setTransformKeyframeEase(store, ref.entity, ref.id, ease)),
  );
  inspector.append(
    inspectorRemove(
      () => removeTransformKeyframe(store, ref.entity, ref.id),
      t("timeline.removeItemTip"),
    ),
  );
}

/** Each basis a play's rate counts per, as the inspector names it. */
const BASIS_LABEL: Readonly<Record<FXEmissionBasis, TKey>> = {
  time: "timeline.overTime",
  distance: "timeline.overDistance",
};

/** What the rate field says it counts, by the play's basis. */
const RATE_TIP: Readonly<Record<FXEmissionBasis, TKey>> = {
  time: "timeline.rateTip",
  distance: "timeline.rateOverDistanceTip",
};

/** A partial edit of a spawn action, previewed live (no history entry) or committed. */
type SpawnActionCommit = (patch: SpawnActionPatch, live: boolean) => void;

/**
 * Where a spawn action lives, which decides how its play may run: an event's may run forever and
 * count over distance; a reaction's lasts at least a frame and counts over time (it spawns from
 * where a particle died, which does not move).
 */
type SpawnActionHost =
  | { readonly kind: "event"; readonly commitBasis: (over: FXEmissionBasis) => void }
  | { readonly kind: "reaction" };

/** The row picking what a play's rate counts per. */
function basisField(over: FXEmissionBasis, commit: (over: FXEmissionBasis) => void): HTMLElement {
  return dropdownField(
    t("timeline.over"),
    FX_EMISSION_BASES.map((value) => ({ value, label: t(BASIS_LABEL[value]) })),
    over,
    (value) => {
      const basis = asEmissionBasis(value);
      if (basis !== undefined) {
        commit(basis);
      }
    },
    t("timeline.overTip"),
  );
}

/**
 * A play's rate curve when it is switched on: the rate as it is throughout, in a window up to twice
 * the rate.
 */
const DEFAULT_RATE_CURVE: FXCurveData = {
  points: [
    { position: 0, value: 1, interpolation: "smooth" },
    { position: 1, value: 1, interpolation: "smooth" },
  ],
  min: 0,
  max: 2,
};

/**
 * A play's rate curve: a switch that adds or removes it and, while it is on, the curve. Shown for
 * a play with a duration above 0 only, the duration the curve is laid over.
 */
function rateCurveFields(
  curve: FXCurveData | undefined,
  commit: SpawnActionCommit,
  slot: RateCurveSlot,
): HTMLElement[] {
  const toggle = createSwitchControl({
    title: t("timeline.rateCurve"),
    description: t("timeline.rateCurveTip"),
    value: curve !== undefined,
    onChange: (on) => commit({ rateCurve: on ? DEFAULT_RATE_CURVE : NO_RATE_CURVE }, false),
  });
  const row = field(t("timeline.rateCurve"), toggle.element, {
    rowClassName: "timeline-inspector__row",
    labelClassName: "timeline-inspector__label",
  });
  if (curve === undefined) {
    return [row];
  }
  const editor = slot.editors.editorFor(slot.itemId, curve, commit);
  return [row, createElement("div", { className: "timeline-inspector__curve" }, [editor.element])];
}

/**
 * The fields of a spawn action - an event's or a reaction's (see {@link SpawnActionHost}): the burst
 * count, or the play rate, what it counts per, duration and rate curve.
 */
function spawnActionFields(
  action: SpawnAction,
  commit: SpawnActionCommit,
  host: SpawnActionHost,
  rateCurve: RateCurveSlot,
): HTMLElement[] {
  if (action.kind === "burst") {
    return [
      inspectorField(
        t("field.count"),
        action.count,
        { min: 0, step: 1, precision: 0 },
        (count) => commit({ count }, false),
        t("timeline.countTip"),
        (count) => commit({ count }, true),
      ),
    ];
  }
  const rate = inspectorField(
    t("field.rate"),
    action.rate,
    { min: 0, step: 0.1 },
    (value) => commit({ rate: value }, false),
    t(RATE_TIP[action.over ?? "time"]),
    (value) => commit({ rate: value }, true),
  );
  const duration =
    host.kind === "event"
      ? durationField(
          action.duration,
          (value) => commit({ duration: value }, false),
          () => commit({ duration: action.duration <= 0 ? DEFAULT_PLAY_DURATION : 0 }, false),
          t("timeline.durationTip"),
          (value) => commit({ duration: value }, true),
        )
      : inspectorField(
          t("field.duration"),
          action.duration,
          { min: 0, step: 0.1 },
          (value) => commit({ duration: value }, false),
          t("timeline.reactionDurationTip"),
          (value) => commit({ duration: value }, true),
        );
  const curve = action.duration > 0 ? rateCurveFields(action.rateCurve, commit, rateCurve) : [];
  return host.kind === "event"
    ? [rate, basisField(action.over ?? "time", host.commitBasis), duration, ...curve]
    : [rate, duration, ...curve];
}

/** The label of each particle event a reaction fires on. */
const EVENT_LABEL: Readonly<Record<ParticleEventKind, TKey>> = {
  birth: "timeline.reactionOnBirth",
  death: "timeline.reactionOnDeath",
  signal: "timeline.reactionOnSignal",
};

/**
 * A reaction's particle event: a birth, a death, or a signal `source` declares. A signal it no
 * longer declares stays listed while the reaction fires on it.
 */
function eventField(
  on: FXParticleEventType,
  source: EmitterDoc | undefined,
  commit: (on: FXParticleEventType) => void,
): HTMLElement {
  const declared = particleEventsOf(source);
  const events = declared.some((event) => sameParticleEvent(event, on))
    ? declared
    : [...declared, on];
  return dropdownField(
    t("timeline.reactionEvent"),
    events.map((event) => ({
      value: particleEventKey(event),
      label: t(
        EVENT_LABEL[particleEventKind(event)],
        typeof event === "string" ? {} : { signal: event.signal },
      ),
    })),
    particleEventKey(on),
    (value) => {
      const event = events.find((candidate) => particleEventKey(candidate) === value);
      if (event !== undefined) {
        commit(event);
      }
    },
    t("timeline.reactionEventTip"),
  );
}

/**
 * The inspector for one reaction of `target` (picked from its timeline sub-row, not the time
 * selection): what it reacts to - any emitter that closes no cycle - on which particle event, and
 * its action.
 */
export function renderReactionInspector(
  ctx: InspectorContext,
  target: EmitterDoc,
  reaction: Reaction,
): void {
  const { inspector, store } = ctx;
  clearChildren(inspector);
  const emitters = store.getSource().scene.emitters;
  inspector.append(
    inspectorTitle(reactionTitle(reaction)),
    dropdownField(
      t("timeline.reactionSource"),
      reactionSourceCandidates(emitters, target.id, reaction.id).map((emitter) => ({
        value: emitter.id,
        label: emitter.name,
      })),
      reaction.source,
      (source) => updateReaction(store, target.id, reaction.id, { source }),
      t("timeline.reactionSourceTip"),
    ),
    eventField(
      reaction.on,
      emitters.find((emitter) => emitter.id === reaction.source),
      (on) => updateReaction(store, target.id, reaction.id, { on }),
    ),
    ...spawnActionFields(
      reaction,
      (patch, live) => updateReaction(store, target.id, reaction.id, patch, live),
      { kind: "reaction" },
      { itemId: reaction.id, editors: ctx.rateCurves },
    ),
    inspectorRemove(
      () => removeReaction(store, target.id, reaction.id),
      t("timeline.removeReactionTip"),
    ),
  );
}
