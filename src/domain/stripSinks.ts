/** The settings of the trail and the ribbon sinks. */

import { FX_TRAIL_MAX_FRAMES, type FXRibbonUV, type FXStripOptions } from "sparcoon/editor";

import type { FXParamMeta } from "../engine/core/nodes/FXSocketSpec";
import { parseFiniteNumber } from "../util/guards";
import type { EditorGraph } from "./graphModel";
import { coerceRenderMode, RENDER_MODE_PARAM_KEY, type RenderMode } from "./renderMode";
import { RENDER_SINK_ID, type StripHost } from "./sinkIdentity";

const DEFAULT_TRAIL_FRAMES = 16;
const DEFAULT_TRAIL_INTERVAL = 0.03;

/** The shortest sample interval offered, in seconds - below a frame it only repeats points. */
export const MIN_TRAIL_INTERVAL = 0.001;

/** The trail sink's history length in recorded points per particle. Structural: it sizes the
 *  history buffer, so a change rebuilds the trail. */
export const TRAIL_FRAMES_PARAM: FXParamMeta = {
  kind: "value",
  type: "float",
  default: DEFAULT_TRAIL_FRAMES,
  min: 2,
  max: FX_TRAIL_MAX_FRAMES,
  step: 1,
};

export const TRAIL_FRAMES_PARAM_KEY = "trailFrames";

/** The trail sink's seconds between two recorded points - with the length, how long the trail is. */
export const TRAIL_INTERVAL_PARAM: FXParamMeta = {
  kind: "value",
  type: "float",
  default: DEFAULT_TRAIL_INTERVAL,
  min: MIN_TRAIL_INTERVAL,
  step: 0.005,
};

export const TRAIL_INTERVAL_PARAM_KEY = "trailInterval";

/** A whole history length in `[2, FX_TRAIL_MAX_FRAMES]`, defaulting on anything unreadable. */
function coerceTrailFrames(value: unknown): number {
  const frames = Math.floor(parseFiniteNumber(value) ?? DEFAULT_TRAIL_FRAMES);
  return Math.min(FX_TRAIL_MAX_FRAMES, Math.max(2, frames));
}

/** A sample interval clamped to at least {@link MIN_TRAIL_INTERVAL} seconds (like
 *  {@link coerceTrailFrames}, a too-small value clamps), defaulting on anything unreadable. */
function coerceTrailInterval(value: unknown): number {
  return Math.max(MIN_TRAIL_INTERVAL, parseFiniteNumber(value) ?? DEFAULT_TRAIL_INTERVAL);
}

/** An emitter trail graph's runtime config: how it composites and how much path it keeps. */
export interface TrailSinkConfig {
  readonly renderMode: RenderMode;
  readonly frames: number;
  readonly sampleInterval: number;
}

/** Reads a trail graph's surface-sink parameters into a {@link TrailSinkConfig}. */
export function readTrailSinkConfig(trailGraph: EditorGraph): TrailSinkConfig {
  const surface = trailGraph.nodes[RENDER_SINK_ID]?.parameters;
  return {
    renderMode: coerceRenderMode(surface?.[RENDER_MODE_PARAM_KEY]),
    frames: coerceTrailFrames(surface?.[TRAIL_FRAMES_PARAM_KEY]),
    sampleInterval: coerceTrailInterval(surface?.[TRAIL_INTERVAL_PARAM_KEY]),
  };
}

/** How `p_uv.x` runs along a ribbon: each point's age over its lifetime, or a repeat every few
 *  particles. */
export type RibbonUVMode = FXRibbonUV["mode"];

const RIBBON_UV_OPTIONS: readonly RibbonUVMode[] = ["stretch", "tile"];
const DEFAULT_RIBBON_UV: RibbonUVMode = "stretch";
const DEFAULT_RIBBON_TILE = 4;

/** The ribbon sink's UV mode. Structural: it is fixed when the ribbon is built. */
export const RIBBON_UV_PARAM: FXParamMeta = {
  kind: "structural",
  type: "enum",
  options: RIBBON_UV_OPTIONS,
  default: DEFAULT_RIBBON_UV,
};

export const RIBBON_UV_PARAM_KEY = "ribbonUV";

/** The ribbon sink's particles per repeat of `p_uv.x`, in the tile mode. */
export const RIBBON_TILE_PARAM: FXParamMeta = {
  kind: "value",
  type: "float",
  default: DEFAULT_RIBBON_TILE,
  min: 1,
  step: 1,
};

export const RIBBON_TILE_PARAM_KEY = "ribbonTile";

/**
 * The ribbon sink's Head flag: the ribbon reaches on to the particle a birth would seed now, while a
 * play emits from the emitter's pose. Structural: it is fixed when the ribbon is built.
 */
export const RIBBON_HEAD_PARAM: FXParamMeta = {
  kind: "structural",
  type: "flag",
  default: false,
};

export const RIBBON_HEAD_PARAM_KEY = "ribbonHead";

const RIBBON_SECTION_OFF = "off";

/** The ribbon sink's Section choices: off, or particles per section, a power of two. */
const RIBBON_SECTION_OPTIONS: readonly string[] = [
  RIBBON_SECTION_OFF,
  ...[2, 4, 8, 16, 32, 64, 128, 256].map(String),
];

/**
 * The ribbon sink's Section: particles per ribbon, the ribbon breaking before every particle whose
 * id is a multiple of it, or off. Structural: it is fixed when the ribbon is built.
 */
export const RIBBON_SECTION_PARAM: FXParamMeta = {
  kind: "structural",
  type: "enum",
  options: RIBBON_SECTION_OPTIONS,
  default: RIBBON_SECTION_OFF,
};

export const RIBBON_SECTION_PARAM_KEY = "ribbonSection";

/** Particles per section for a Section value, 0 for off or anything unreadable. */
function coerceRibbonSection(value: unknown): number {
  return typeof value === "string" &&
    value !== RIBBON_SECTION_OFF &&
    RIBBON_SECTION_OPTIONS.includes(value)
    ? Number(value)
    : 0;
}

/** A whole particle count of at least 1, defaulting on anything unreadable. */
function coerceRibbonTile(value: unknown): number {
  return Math.max(1, Math.floor(parseFiniteNumber(value) ?? DEFAULT_RIBBON_TILE));
}

/**
 * An emitter ribbon graph's runtime config: how it composites, how `p_uv.x` runs along it, whether
 * it ends at the particle a birth would seed now, and its particles per section (0: none).
 */
export interface RibbonSinkConfig {
  readonly renderMode: RenderMode;
  readonly uv: FXRibbonUV;
  readonly head: boolean;
  readonly section: number;
}

/** Reads a ribbon graph's surface-sink parameters into a {@link RibbonSinkConfig}. */
export function readRibbonSinkConfig(ribbonGraph: EditorGraph): RibbonSinkConfig {
  const surface = ribbonGraph.nodes[RENDER_SINK_ID]?.parameters;
  return {
    renderMode: coerceRenderMode(surface?.[RENDER_MODE_PARAM_KEY]),
    uv:
      surface?.[RIBBON_UV_PARAM_KEY] === "tile"
        ? { mode: "tile", particles: coerceRibbonTile(surface[RIBBON_TILE_PARAM_KEY]) }
        : { mode: "stretch" },
    head: surface?.[RIBBON_HEAD_PARAM_KEY] === true,
    section: coerceRibbonSection(surface?.[RIBBON_SECTION_PARAM_KEY]),
  };
}

/** Each strip's sink config. */
export interface StripSinkConfigs {
  readonly trail: TrailSinkConfig;
  readonly ribbon: RibbonSinkConfig;
}

/** Reads strip `host`'s graph's surface-sink parameters into its config. */
export function readStripSinkConfig<K extends StripHost>(
  host: K,
  graph: EditorGraph,
): StripSinkConfigs[K] {
  const readers: {
    readonly [H in StripHost]: (graph: EditorGraph) => StripSinkConfigs[H];
  } = {
    trail: readTrailSinkConfig,
    ribbon: readRibbonSinkConfig,
  };
  return readers[host](graph);
}

/** What a strip's runtime options take from its sink config, besides its render artifact. */
export type StripRuntimeFields = {
  readonly [K in StripHost]: Omit<FXStripOptions[K], "render">;
};

/** The runtime option fields strip `host` takes from `config` (see {@link StripRuntimeFields}). */
export function stripRuntimeFields<K extends StripHost>(
  host: K,
  config: StripSinkConfigs[K],
): StripRuntimeFields[K] {
  const fields: {
    readonly [H in StripHost]: (config: StripSinkConfigs[H]) => StripRuntimeFields[H];
  } = {
    trail: ({ frames, sampleInterval }) => ({ frames, sampleInterval }),
    ribbon: ({ uv, head, section }) => ({ uv, head, ...(section > 0 ? { section } : {}) }),
  };
  return fields[host](config);
}
