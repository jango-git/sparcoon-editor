/**
 * Timeline formatting helpers: a time's fraction along the lane, and the marker-tooltip / event
 * strings. Rotation is always surfaced as Euler degrees (the key stores a quaternion).
 */

import type { FXEmissionBasis, FXParticleEventType } from "sparcoon";

import { type ParticleEventKind, particleEventKind } from "../../domain/particleEvents";
import { t, type TKey } from "../../i18n";
import type { PlayAction, Reaction, SpawnAction, TimelineEvent } from "../../model/editorState";
import type { TransformChannel } from "../../model/transform";
import { clamp } from "../../util/math";
import { channelToDisplay } from "./transformChannel";

/**
 * The lane covers a padded window beyond the authored [0, duration] (RANGE_PAD before 0 and past
 * the end); every time<->lane-position mapping goes through the helpers below to stay consistent.
 */
const RANGE_PAD = 0.2;

/** The lane's left-edge time (seconds), i.e. the padded window start (negative). */
export function rangeStart(total: number): number {
  return -total * RANGE_PAD;
}

/** The full time span the lane covers (seconds): the authored duration plus both pads. */
export function rangeSpan(total: number): number {
  return total * (1 + 2 * RANGE_PAD);
}

/** A time's fraction along the padded lane, clamped to `[0, 1]`. */
export function fraction(time: number, total: number): number {
  const span = rangeSpan(total);
  return span > 0 ? clamp((time - rangeStart(total)) / span, 0, 1) : 0;
}

/** The time (seconds) at fraction `f` [0, 1] across the padded lane - the inverse of {@link fraction}. */
export function timeAtFraction(fractionValue: number, total: number): number {
  return rangeStart(total) + fractionValue * rangeSpan(total);
}

/** A duration (seconds) as a fraction of the lane's width (a play event's span, a drag delta). */
export function spanFraction(seconds: number, total: number): number {
  const span = rangeSpan(total);
  return span > 0 ? seconds / span : 0;
}

/** The label of each basis a play's rate counts per, as it reads after the number. */
const RATE_UNIT: Readonly<Record<FXEmissionBasis, TKey>> = {
  time: "timeline.ratePerSecond",
  distance: "timeline.ratePerUnit",
};

/** A play's rate with its unit: per second, or per unit travelled. */
function rateText(play: PlayAction): string {
  return t(RATE_UNIT[play.over ?? "time"], { rate: trimNumber(play.rate) });
}

export function describeEvent(event: TimelineEvent): string {
  if (event.kind === "burst") {
    return t("timeline.burstTooltip", { t: trimNumber(event.time), count: String(event.count) });
  }
  // A play with duration 0 emits forever - its tooltip says so instead of "0s".
  if (event.duration <= 0) {
    return t("timeline.playInfiniteTooltip", { t: trimNumber(event.time), rate: rateText(event) });
  }
  return t("timeline.playTooltip", {
    t: trimNumber(event.time),
    rate: rateText(event),
    duration: trimNumber(event.duration),
  });
}

/** A reaction's strings by the kind of event it fires on and its action: its title, the menu item
 *  adding one, and its tooltip. A signal's take its name as `{signal}`. */
const REACTION_TEXT: Readonly<
  Record<
    ParticleEventKind,
    Readonly<Record<SpawnAction["kind"], { title: TKey; add: TKey; tooltip: TKey }>>
  >
> = {
  birth: {
    burst: {
      title: "timeline.burstOnBirth",
      add: "timeline.addBurstOnBirth",
      tooltip: "timeline.burstOnBirthTooltip",
    },
    play: {
      title: "timeline.playOnBirth",
      add: "timeline.addPlayOnBirth",
      tooltip: "timeline.playOnBirthTooltip",
    },
  },
  death: {
    burst: {
      title: "timeline.burstOnDeath",
      add: "timeline.addBurstOnDeath",
      tooltip: "timeline.burstOnDeathTooltip",
    },
    play: {
      title: "timeline.playOnDeath",
      add: "timeline.addPlayOnDeath",
      tooltip: "timeline.playOnDeathTooltip",
    },
  },
  signal: {
    burst: {
      title: "timeline.burstOnSignal",
      add: "timeline.addBurstOnSignal",
      tooltip: "timeline.burstOnSignalTooltip",
    },
    play: {
      title: "timeline.playOnSignal",
      add: "timeline.addPlayOnSignal",
      tooltip: "timeline.playOnSignalTooltip",
    },
  },
};

function reactionText(
  on: FXParticleEventType,
  kind: SpawnAction["kind"],
): { title: TKey; add: TKey; tooltip: TKey } {
  return REACTION_TEXT[particleEventKind(on)][kind];
}

/** The `{signal}` parameter of a reaction's strings. */
function signalParameter(on: FXParticleEventType): { signal?: string } {
  return typeof on === "string" ? {} : { signal: on.signal };
}

/** A reaction's title: "Burst on birth", "Play on death", "Burst on hit"... */
export function reactionTitle(reaction: Reaction): string {
  return t(reactionText(reaction.on, reaction.kind).title, signalParameter(reaction.on));
}

/** The menu item adding a `kind` reaction firing `on` a particle event of `sourceName`. */
export function addReactionLabel(
  on: FXParticleEventType,
  kind: SpawnAction["kind"],
  sourceName: string,
): string {
  return t(reactionText(on, kind).add, { source: sourceName, ...signalParameter(on) });
}

/** A reaction's tooltip: what it spawns at each event of `sourceName`'s particles. */
export function describeReaction(reaction: Reaction, sourceName: string): string {
  const key = reactionText(reaction.on, reaction.kind).tooltip;
  const signal = signalParameter(reaction.on);
  if (reaction.kind === "burst") {
    return t(key, { source: sourceName, count: String(reaction.count), ...signal });
  }
  return t(key, {
    ...signal,
    source: sourceName,
    rate: rateText(reaction),
    duration: trimNumber(reaction.duration),
  });
}

export function formatValue(value: number | readonly number[]): string {
  if (typeof value === "number") {
    return trimNumber(value);
  }
  return `[${value.map(trimNumber).join(", ")}]`;
}

/** A transform keyframe value for a marker tooltip - rotation shown as Euler degrees. */
export function formatChannel(
  channel: TransformChannel,
  value: number | readonly number[],
): string {
  if (channel === "rotation") {
    return `[${channelToDisplay(channel, value).map(trimNumber).join(", ")}]deg`;
  }
  return formatValue(value);
}

export function trimNumber(value: number): string {
  return Number.parseFloat(value.toFixed(3)).toString();
}
