/**
 * Row-content builders for the timeline: draggable markers, read-only summary diamonds, and label
 * cells. Pure factories - drag/selection come in as callbacks, decoupled from the panel's state.
 */

import { type ParticleEventKind, particleEventKind } from "../../domain/particleEvents";
import { t, type TKey } from "../../i18n";
import type { EmitterDoc, Keyframe, Reaction } from "../../model/editorState";
import { emitterEntity, type SceneEntity } from "../../model/entity";
import { frameOf } from "../../model/frames";
import type { TransformChannel } from "../../model/transform";
import { clamp } from "../../util/math";
import { attachTooltip } from "../components/tooltip";
import { createElement } from "../dom";
import { icon, timelineIcons, viewportIcons } from "../icons";
import {
  describeEvent,
  describeReaction,
  formatChannel,
  formatValue,
  fraction,
  reactionTitle,
  spanFraction,
} from "./timelineFormat";
import { beginRename, rowActionButton, timelineIcon } from "./timelineRowLabel";
import type { ItemPointerHandler, ItemRef, Marker } from "./timelineTypes";

/** The icon of a reaction's row, by the particle event it fires on. */
const REACTION_ICONS: Readonly<Record<ParticleEventKind, string>> = {
  birth: timelineIcons.reactionBirth,
  death: timelineIcons.reaction,
  signal: timelineIcons.reactionSignal,
};

/** The i18n key for each transform channel label (rotation is edited/displayed as Euler degrees). */
export const CHANNEL_LABEL: Record<TransformChannel, TKey> = {
  position: "field.position",
  rotation: "field.rotation",
  scale: "field.scale",
};

/** Draggable markers for a Timeline Value track's keyframes. */
export function keyframeMarkers(
  entity: SceneEntity,
  track: EmitterDoc["tracks"][number],
  total: number,
  fps: number,
  onItemPointerDown: ItemPointerHandler,
): Marker[] {
  const output: Marker[] = [];
  for (const key of track.keys) {
    const dot = createElement("div", { className: "timeline-key" });
    dot.style.left = `${fraction(key.time, total) * 100}%`;
    attachTooltip(
      dot,
      t("timeline.keyframe"),
      t("timeline.keyframeTooltip", {
        track: track.name,
        frame: String(frameOf(key.time, fps)),
        value: formatValue(key.value),
      }),
      "pointer",
    );
    const ref: ItemRef = { entity, kind: "key", id: key.id };
    dot.addEventListener("pointerdown", (down) => onItemPointerDown(down, ref));
    output.push({ element: dot, ref });
  }
  return output;
}

/** Draggable markers for one transform channel's keyframes on an entity. */
export function transformKeyMarkers(
  entity: SceneEntity,
  channel: TransformChannel,
  keys: readonly Keyframe[],
  total: number,
  fps: number,
  onItemPointerDown: ItemPointerHandler,
): Marker[] {
  const output: Marker[] = [];
  for (const key of keys) {
    const dot = createElement("div", { className: "timeline-key" });
    dot.style.left = `${fraction(key.time, total) * 100}%`;
    attachTooltip(
      dot,
      t(CHANNEL_LABEL[channel]),
      t("timeline.transformKeyTooltip", {
        channel: t(CHANNEL_LABEL[channel]),
        frame: String(frameOf(key.time, fps)),
        value: formatChannel(channel, key.value),
      }),
      "pointer",
    );
    const ref: ItemRef = { entity, kind: "transformKey", channel, id: key.id };
    dot.addEventListener("pointerdown", (down) => onItemPointerDown(down, ref));
    output.push({ element: dot, ref });
  }
  return output;
}

/** Draggable markers for an emitter's spawn events (burst dots / play bars). */
export function eventMarkers(
  emitter: EmitterDoc,
  total: number,
  onItemPointerDown: ItemPointerHandler,
): Marker[] {
  const entity = emitterEntity(emitter.id);
  const output: Marker[] = [];
  for (const event of emitter.events) {
    const timeFraction = fraction(event.time, total);
    const marker = createElement("div", {
      className:
        event.kind === "burst"
          ? "timeline-event timeline-event--burst"
          : "timeline-event timeline-event--play",
    });
    marker.style.left = `${timeFraction * 100}%`;
    // Editor-only events (see EmitterDoc.liveEvents) are drawn hollow: they play here, not in the game.
    marker.classList.toggle("timeline-event--live", emitter.liveEvents === true);
    if (event.kind === "play") {
      if (event.duration <= 0) {
        // An infinite play runs PAST the timeline end to the lane's right edge.
        marker.classList.add("timeline-event--infinite");
        marker.style.width = `${(1 - timeFraction) * 100}%`;
      } else {
        const windowEnd = fraction(total, total);
        const span = clamp(spanFraction(event.duration, total), 0, windowEnd - timeFraction);
        marker.style.width = `${span * 100}%`;
      }
    }
    attachTooltip(
      marker,
      event.kind === "burst" ? t("timeline.burst") : t("timeline.play"),
      describeEvent(event),
      "pointer",
    );
    const ref: ItemRef = { entity, kind: "event", id: event.id };
    marker.addEventListener("pointerdown", (down) => onItemPointerDown(down, ref));
    output.push({ element: marker, ref });
  }
  return output;
}

/**
 * Mirrors every keyframe from `tracks` onto a header lane as small read-only diamonds - visible
 * even while the object is collapsed. Not registered as markers, so purely visual (not selectable).
 */
export function appendSummaryKeys(
  lane: HTMLElement,
  tracks: readonly { readonly keys: readonly Keyframe[] }[],
  total: number,
): void {
  for (const track of tracks) {
    for (const key of track.keys) {
      const dot = createElement("div", { className: "timeline-key timeline-key--summary" });
      dot.style.left = `${fraction(key.time, total) * 100}%`;
      lane.append(dot);
    }
  }
}

/**
 * A top-level entity label (the VFX group): icon + name (double-click to rename inline - one of
 * three surfaces editing the project name, see {@link VfxDoc}); click selects/expands.
 */
export function buildEntityLabel(
  entity: SceneEntity,
  name: string,
  onSelect: (entity: SceneEntity) => void,
  onRename: (name: string) => void,
): HTMLElement {
  const nameElement = createElement("span", { className: "timeline-row__name", textContent: name });
  nameElement.addEventListener("dblclick", (event) => {
    event.stopPropagation();
    beginRename(name, onRename, nameElement);
  });
  const label = createElement("div", { className: "timeline-row__label" }, [
    timelineIcon(viewportIcons.group),
    nameElement,
  ]);
  label.addEventListener("click", () => onSelect(entity));
  return label;
}

/**
 * The live toggle excludes the channel/param from the TS export (left to the exported effect's
 * live-update API instead). `locked` styling is CSS-only (`is-locked`), never the native `disabled`
 * attribute - a disabled button drops `mouseenter` in every browser, killing the tooltip that
 * explains WHY it's locked; the click handler no-ops instead.
 */
function buildLiveToggle(live: boolean, locked: boolean, onToggle: () => void): HTMLElement {
  const active = locked || live;
  const button = rowActionButton(
    timelineIcons.live,
    locked ? t("timeline.fakeLocked") : t(active ? "timeline.unmarkFake" : "timeline.markFake"),
    locked
      ? t("timeline.fakeLockedTip")
      : t(active ? "timeline.unmarkFakeTip" : "timeline.markFakeTip"),
    () => {
      if (!locked) {
        onToggle();
      }
    },
  );
  button.classList.toggle("is-live", active);
  button.classList.toggle("is-locked", locked);
  return button;
}

/**
 * The label cell for a transform channel sub-row: name, add-key button, live toggle. Clicking the
 * label (not a child button, which stops propagation) selects the owner.
 */
export function buildChannelLabel(
  entity: SceneEntity,
  channel: TransformChannel,
  live: boolean,
  onSelect: (entity: SceneEntity) => void,
  addKey: () => void,
  onToggleLive: () => void,
): HTMLElement {
  const label = createElement("div", { className: "timeline-row__label timeline-track__label" }, [
    createElement("span", { className: "timeline-track__marker" }),
    createElement("span", {
      className: "timeline-row__name",
      textContent: t(CHANNEL_LABEL[channel]),
    }),
    rowActionButton(timelineIcons.addKey, t("timeline.addKey"), t("timeline.addKeyTip"), addKey),
    buildLiveToggle(live, entity.kind === "vfx", onToggleLive),
  ]);
  label.addEventListener("click", () => onSelect(entity));
  return label;
}

/**
 * The label cell for a Timeline Value sub-row: name, add-key button (bakes the caret value), live
 * toggle. Clicking the label (not a child button) selects the owner.
 */
export function buildTrackLabel(
  entity: SceneEntity,
  name: string,
  live: boolean,
  onSelect: (entity: SceneEntity) => void,
  addKey: () => void,
  onToggleLive: () => void,
): HTMLElement {
  const label = createElement("div", { className: "timeline-row__label timeline-track__label" }, [
    createElement("span", { className: "timeline-track__marker" }),
    createElement("span", { className: "timeline-row__name", textContent: name }),
    rowActionButton(timelineIcons.addKey, t("timeline.addKey"), t("timeline.addKeyTip"), addKey),
    buildLiveToggle(live, false, onToggleLive),
  ]);
  label.addEventListener("click", () => onSelect(entity));
  return label;
}

/**
 * The label cell for a reaction sub-row: its kind's glyph, its event's glyph (birth or death), and
 * the source emitter's name - set apart as a link (`onSelectSource` goes to that emitter). Clicking anywhere
 * else picks the reaction for the inspector (`onPick`) - a reaction has no place on the time axis,
 * so it is not a timeline item (no drag, marquee or clipboard).
 */
export function buildReactionLabel(
  reaction: Reaction,
  sourceName: string,
  picked: boolean,
  onPick: () => void,
  onSelectSource: () => void,
): HTMLElement {
  const source = createElement("button", {
    className: "timeline-reaction__source",
    textContent: sourceName,
    type: "button",
  });
  attachTooltip(source, sourceName, t("timeline.goToSource", { source: sourceName }));
  source.addEventListener("click", (event) => {
    event.stopPropagation();
    onSelectSource();
  });
  const event = createElement("span", { className: "timeline-reaction__event" });
  event.append(icon(REACTION_ICONS[particleEventKind(reaction.on)]));
  const label = createElement(
    "div",
    { className: "timeline-row__label timeline-track__label timeline-reaction__label" },
    [
      timelineIcon(reaction.kind === "burst" ? timelineIcons.burst : timelineIcons.play),
      event,
      createElement("span", { className: "timeline-row__name" }, [source]),
    ],
  );
  label.classList.toggle("is-picked", picked);
  attachTooltip(label, reactionTitle(reaction), describeReaction(reaction, sourceName), "pointer");
  label.addEventListener("click", onPick);
  return label;
}

/** A reaction row's lane fill: armed for the whole timeline, since a birth or death can come at any
 *  time. */
export function reactionBand(reaction: Reaction): HTMLElement {
  return createElement("div", {
    className: `timeline-reaction__band timeline-reaction__band--${reaction.kind}`,
  });
}
