/**
 * The reserved sink nodes (behavior's `$spawn`/`$update`, render's `$out`): their identity, the
 * render sink's render-mode/geometry value domain, and how each sink's `FXNodeMeta` is derived from
 * the engine's own targets - so the editor's sink sockets/params never drift from what the engine
 * actually accepts.
 */

import type { FXGeometrySource, FXRenderMode, FXSimulationSpace } from "sparcoon";
import type { FXRibbonUV, FXStripKind, FXStripOptions } from "sparcoon/editor";
import { FX_STRIP_KINDS, FX_TRAIL_MAX_FRAMES } from "sparcoon/editor";
import { fxAcquireVariantGeometry } from "sparcoon/helpers";

import { killSlotOutput, signalSlot } from "../engine/behavior/FXKernelLifecycle.Internal";
import {
  attributeSlot,
  buildParticleBehaviorTargets,
} from "../engine/behavior/FXParticleBehaviorTarget";
import type { FXNodeMeta, FXParamMeta, FXSocketMeta } from "../engine/core/nodes/FXSocketSpec";
import {
  buildParticleTarget,
  FX_MESH_TARGET,
  FX_RIBBON_TARGET,
  FX_TRAIL_TARGET,
  FX_VARIANT_SLOT,
} from "../engine/render/target/FXParticleRenderTarget";
import type { FXTarget } from "../engine/render/target/FXTarget";
import { isRecord } from "../util/guards";
import type { EditorAttribute, EditorGraph } from "./graphModel";

export { signalNameOf, signalSlot } from "../engine/behavior/FXKernelLifecycle.Internal";

/**
 * Reserved sink nodes. Wiring into a sink input authors an {@link EditorGraph.outputBindings}
 * entry. Behavior has two (`spawn` and `update`), render has one, the surface `$out`.
 */
export const SPAWN_SINK_TYPE = "$spawn";
export const UPDATE_SINK_TYPE = "$update";
export const RENDER_SINK_TYPE = "$out";

/** Reserved node ids the sinks occupy (spawn + update on behavior; surface on render). */
export const SPAWN_SINK_ID = "out:spawn";
export const UPDATE_SINK_ID = "out:update";
export const RENDER_SINK_ID = "out";

const SINK_TYPES: ReadonlySet<string> = new Set([
  SPAWN_SINK_TYPE,
  UPDATE_SINK_TYPE,
  RENDER_SINK_TYPE,
]);

export function isSinkType(type: string): boolean {
  return SINK_TYPES.has(type);
}

/** The behavior phase a sink writes in, or `undefined` for the render sink. */
export function sinkPhase(type: string): "spawn" | "update" | undefined {
  if (type === SPAWN_SINK_TYPE) {
    return "spawn";
  }
  if (type === UPDATE_SINK_TYPE) {
    return "update";
  }
  return undefined;
}

/**
 * Which render entity a render graph drives. A `"mesh"` has no `particleTransform` slot or
 * `sortInterval` parameter (posed by its own scene transform, no runtime emitter). A `"trail"` is
 * an emitter's trail graph: a band behind every particle, with its own `width` slot and history
 * parameters instead of geometry, sorting and shadows. A `"ribbon"` is an emitter's ribbon graph:
 * a band through its particles in birth order, with the trail's slots and its own UV parameters.
 */
export type RenderHost = "particle" | "mesh" | "trail" | "ribbon";
export const DEFAULT_RENDER_HOST: RenderHost = "particle";

/** The hosts of an emitter's strips - the graphs drawn through its particles, beside them: the
 *  runtime's kinds of strip. */
export type StripHost = FXStripKind;

/** Every strip host, in the order an emitter lists and draws them. */
export const STRIP_HOSTS: readonly StripHost[] = FX_STRIP_KINDS;

/** Whether `name` (a render host or a graph name) is a strip's (see {@link StripHost}). */
export function isStripHost(name: string): name is StripHost {
  return (STRIP_HOSTS as readonly string[]).includes(name);
}

/** How the surface sink composites the fragment's alpha (see the runtime `FXRenderMode`). */
export type RenderMode = FXRenderMode;
const RENDER_MODE_OPTIONS: readonly RenderMode[] = ["blending", "alphaHash", "alphaTest", "opaque"];
export const DEFAULT_RENDER_MODE: RenderMode = "blending";

/** Normalizes an unknown `renderMode` parameter value to a known mode. */
export function coerceRenderMode(value: unknown): RenderMode {
  return (RENDER_MODE_OPTIONS as readonly string[]).includes(value as string)
    ? (value as RenderMode)
    : DEFAULT_RENDER_MODE;
}

/** Built-in per-particle geometry primitives - a plane is the billboard default, an octagon the
 *  plane less its corners, for a texture empty there. */
export type GeometryKind = "plane" | "octagon" | "box" | "sphere";
const GEOMETRY_OPTIONS: readonly GeometryKind[] = ["plane", "octagon", "box", "sphere"];
export const DEFAULT_GEOMETRY: GeometryKind = "plane";

/** Normalizes an unknown `geometry` parameter value to a known primitive (a `"mesh:"`-prefixed custom
 *  choice or variants - see {@link coerceGeometrySource} - fall through to the primitive default
 *  here). */
export function coerceGeometry(value: unknown): GeometryKind {
  return (GEOMETRY_OPTIONS as readonly unknown[]).includes(value)
    ? (value as GeometryKind)
    : DEFAULT_GEOMETRY;
}

/** One mesh of a variants geometry, as the sink stores it: a mesh asset of the content library
 *  (`""` until one is picked) and how often a particle draws it relative to the others. */
export interface GeometryVariant {
  readonly mesh: string;
  readonly weight: number;
}

/** The discriminated choice an emitter's or VFX mesh's geometry resolves to: a built-in
 *  primitive, a custom mesh asset from the content library, or several of them, of which each
 *  particle draws one. */
export type GeometrySource =
  | { readonly kind: "primitive"; readonly primitive: GeometryKind }
  | { readonly kind: "custom"; readonly meshAssetName: string }
  | { readonly kind: "variants"; readonly variants: readonly GeometryVariant[] };

/** The `geometry` parameter's stored-value prefix for a custom mesh-asset choice, e.g. `"mesh:wheel"` -
 *  disambiguates a mesh asset from a built-in primitive in the single structural string. */
const CUSTOM_GEOMETRY_PREFIX = "mesh:";

/** The `geometry` parameter's value choosing variants, listed in {@link RENDER_VARIANTS_PARAM}. */
export const VARIANTS_GEOMETRY = "variants";

/** The surface sink's list of {@link GeometryVariant}s, shown when the geometry is
 *  {@link VARIANTS_GEOMETRY}. */
export const RENDER_VARIANTS_PARAM = "variants";

/** The weight of a newly added variant. */
export const DEFAULT_VARIANT_WEIGHT = 1;

/** Whether `entry` is a {@link GeometryVariant}: a mesh name and a finite weight of 0 or more. */
export function isGeometryVariant(entry: unknown): entry is GeometryVariant {
  return (
    isRecord(entry) &&
    typeof entry["mesh"] === "string" &&
    typeof entry["weight"] === "number" &&
    Number.isFinite(entry["weight"]) &&
    entry["weight"] >= 0
  );
}

/** The well-formed entries of an unknown stored variant list. */
export function coerceGeometryVariants(value: unknown): GeometryVariant[] {
  return Array.isArray(value) ? value.filter(isGeometryVariant) : [];
}

/** Normalizes a render sink's `geometry` (and, for variants, `variants`) parameter values to a
 *  {@link GeometrySource}: a `"mesh:<name>"` value is a custom mesh-asset reference (need not
 *  still exist), {@link VARIANTS_GEOMETRY} the variants listed on a particle emitter's sink,
 *  anything else a primitive. */
export function coerceGeometrySource(
  parameters: Readonly<Record<string, unknown>> | undefined,
  host: RenderHost = DEFAULT_RENDER_HOST,
): GeometrySource {
  const value = parameters?.["geometry"];
  if (typeof value === "string" && value.startsWith(CUSTOM_GEOMETRY_PREFIX)) {
    return { kind: "custom", meshAssetName: value.slice(CUSTOM_GEOMETRY_PREFIX.length) };
  }
  if (value === VARIANTS_GEOMETRY && host === "particle") {
    return {
      kind: "variants",
      variants: coerceGeometryVariants(parameters?.[RENDER_VARIANTS_PARAM]),
    };
  }
  return { kind: "primitive", primitive: coerceGeometry(value) };
}

/**
 * The variants `source` draws, every row of the list so that an index means its row: all of them
 * once one has a mesh, none while none has (the default primitive is drawn then) or for another
 * geometry. A row with no mesh draws the plane and is never picked by weight.
 */
export function drawnGeometryVariants(source: GeometrySource): readonly GeometryVariant[] {
  return source.kind === "variants" && source.variants.some((variant) => variant.mesh !== "")
    ? source.variants
    : [];
}

/**
 * The thresholds `variant-pick` compares a particle's pick in `[0, 1)` with: the share of the
 * weights of `variants` up to each but the last, a row with no mesh weighing 0. A weight of 0 is
 * never drawn, and when every weight is 0 the rows with a mesh count as equal.
 */
export function variantThresholds(variants: readonly GeometryVariant[]): number[] {
  const picked = variants.map((variant) => (variant.mesh === "" ? 0 : variant.weight));
  const weights = picked.some((weight) => weight > 0)
    ? picked
    : variants.map((variant) => (variant.mesh === "" ? 0 : 1));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let running = 0;
  return weights.slice(0, -1).map((weight) => (running += weight) / total);
}

/**
 * Translates a GeometrySource into the artifact's external slot. A custom mesh asset is referenced
 * by name, not embedded. Variants draw the rows {@link drawnGeometryVariants} lists, a row with no
 * mesh by an unbound name, and the default primitive when it lists none.
 */
export function toArtifactGeometrySource(source: GeometrySource): FXGeometrySource {
  switch (source.kind) {
    case "primitive":
      return { type: "primitive", primitive: source.primitive };
    case "custom":
      return { type: "custom", external: source.meshAssetName };
    case "variants": {
      const drawn = drawnGeometryVariants(source);
      return drawn.length === 0
        ? { type: "primitive", primitive: DEFAULT_GEOMETRY }
        : {
            type: "variants",
            externals: drawn.map((variant) => variant.mesh),
            acquire: fxAcquireVariantGeometry,
          };
    }
  }
}

/** The mesh assets `geometry` draws, each once, in order. */
export function artifactMeshNames(geometry: FXGeometrySource): string[] {
  switch (geometry.type) {
    case "primitive":
      return [];
    case "custom":
      return [geometry.external];
    case "variants":
      return [...new Set(geometry.externals.filter((name) => name !== ""))];
  }
}

/** A key of `geometry`, equal for two geometries that draw the same. */
export function artifactGeometryKey(geometry: FXGeometrySource): string {
  return JSON.stringify(geometry);
}

function slotSocket(output: {
  slot: string;
  type: { glslTypeName: FXSocketMeta["type"] };
  required: boolean;
}): FXSocketMeta {
  return {
    key: output.slot,
    type: output.type.glslTypeName,
    required: output.required,
  };
}

/** Picks the named target output slots (in the given order), skipping any absent. */
function builtinSockets(
  outputs: readonly {
    slot: string;
    type: { glslTypeName: FXSocketMeta["type"] };
    required: boolean;
  }[],
  names: readonly string[],
): readonly FXSocketMeta[] {
  const byName = new Map(outputs.map((output) => [output.slot, output]));
  return names.flatMap((name) => {
    const output = byName.get(name);
    return output === undefined ? [] : [slotSocket(output)];
  });
}

// Behavior sink builtins: the whole `position` vec3 (not per-axis slots), plus the birth-only
// `lifetime` at spawn only, and `kill` on both. Types come from the engine target so they never
// drift.
const behaviorTargets = buildParticleBehaviorTargets();

/** The kill socket of a behavior target that has a kill slot. */
function killSockets(target: { readonly killSlot?: string }): readonly FXSocketMeta[] {
  return target.killSlot === undefined ? [] : [slotSocket(killSlotOutput(target.killSlot))];
}

const SPAWN_SINK_BUILTINS: readonly FXSocketMeta[] = [
  ...builtinSockets(behaviorTargets.spawn.outputs, ["position", "lifetime"]),
  ...killSockets(behaviorTargets.spawn),
];
const UPDATE_SINK_BUILTINS: readonly FXSocketMeta[] = [
  ...builtinSockets(behaviorTargets.update.outputs, ["position"]),
  ...killSockets(behaviorTargets.update),
];
/** Whether the surface sink shows a slot in a render mode: `additivity` only when blending, the
 *  `alphaThreshold` cutoff in every mode but opaque, `variant` only with variants to pick from,
 *  `albedo`, the `shadowThreshold` cutoff and the transforms always. */
function showsSurfaceSlot(slot: string, renderMode: RenderMode, variants: boolean): boolean {
  if (slot === "additivity") {
    return renderMode === "blending";
  }
  if (slot === "alphaThreshold") {
    return renderMode !== "opaque";
  }
  if (slot === FX_VARIANT_SLOT) {
    return variants;
  }
  return true;
}

const HOST_TARGETS: Readonly<Record<RenderHost, FXTarget>> = {
  particle: buildParticleTarget(),
  mesh: FX_MESH_TARGET,
  trail: FX_TRAIL_TARGET,
  ribbon: FX_RIBBON_TARGET,
};

/**
 * Surface sink input sockets for a render mode and host: the host's target outputs gated by the
 * mode and by whether the geometry is variants.
 */
function renderSinkInputsFor(
  renderMode: RenderMode,
  host: RenderHost,
  variants: boolean,
): readonly FXSocketMeta[] {
  return HOST_TARGETS[host].outputs
    .filter((output) => showsSurfaceSlot(output.slot, renderMode, variants))
    .map(slotSocket);
}

function attributeSocket(attribute: EditorAttribute): FXSocketMeta {
  return { key: attributeSlot(attribute.name), type: attribute.type, label: attribute.name };
}

/**
 * The update sink's parameter naming the signals its particles raise: one `signal:<name>` slot
 * each, raising the signal on an update whose value is above 0.5.
 */
export const UPDATE_SIGNALS_PARAM = "signals";

/** The signal names an update sink's parameters declare, each once, in their order. */
export function signalNamesOf(parameters: Readonly<Record<string, unknown>>): readonly string[] {
  const value = parameters[UPDATE_SIGNALS_PARAM];
  if (!Array.isArray(value)) {
    return [];
  }
  const names = value.filter(
    (name): name is string => typeof name === "string" && isValidSignalName(name),
  );
  return [...new Set(names)];
}

/** The signals a behavior graph declares on its update sink. */
export function graphSignals(graph: EditorGraph): readonly string[] {
  const sink = graph.nodes[UPDATE_SINK_ID];
  return sink === undefined ? [] : signalNamesOf(sink.parameters);
}

/** Whether `name` can name a signal: a letter, then letters, digits or underscores. */
export function isValidSignalName(name: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_]*$/.test(name);
}

function signalSocket(name: string): FXSocketMeta {
  return { key: signalSlot(name), type: "float", required: false, label: name };
}

/** The render sink's geometry selector: a built-in primitive, variants for a particle emitter,
 *  or (appended when the content library has any) a `"mesh:<name>"` custom mesh asset - see
 *  {@link coerceGeometrySource}. */
function geometryParam(meshAssetNames: readonly string[], withVariants: boolean): FXParamMeta {
  return {
    kind: "structural",
    type: "enum",
    options: [
      ...GEOMETRY_OPTIONS,
      ...(withVariants ? [VARIANTS_GEOMETRY] : []),
      ...meshAssetNames.map((name) => CUSTOM_GEOMETRY_PREFIX + name),
    ] as string[],
    default: DEFAULT_GEOMETRY,
  };
}

/** The surface sink's render-mode selector: how the fragment's alpha composites into the
 *  framebuffer. Structural - reshapes which surface sockets show, so a change rebuilds. */
const RENDER_MODE_PARAM: FXParamMeta = {
  kind: "structural",
  type: "enum",
  options: RENDER_MODE_OPTIONS,
  default: DEFAULT_RENDER_MODE,
};

export const RENDER_MODE_PARAM_KEY = "renderMode";

/** The render sink's camera depth-sort interval (frames, `0` = off). A runtime emitter setting,
 *  not a compile input - the preview maps it to `FXEmitter.sortCamera`/`sortFraction = 1/N`. */
const SORT_INTERVAL_PARAM: FXParamMeta = {
  kind: "value",
  type: "float",
  default: 0,
  min: 0,
  step: 1,
};

export const RENDER_SORT_INTERVAL_PARAM = "sortInterval";

/** The render sink's sort interval as a non-negative whole number of frames (0 = no sorting). */
export function coerceSortInterval(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

/** The render sink's cast-shadow flag: compiles the graph's shadow program, which the runtime
 *  builds a customDepthMaterial from, so the shadow silhouette honors the authored shape/alpha.
 *  Without it the graph has no shadow program. */
const CAST_SHADOW_PARAM: FXParamMeta = {
  kind: "structural",
  type: "flag",
  default: false,
};

export const RENDER_CAST_SHADOW_PARAM = "castShadow";

/** The render sink's receive-shadow flag: lets scene lights shadow this surface (visible only on a
 *  lit graph - an unlit surface has no light chain to be shadowed). Read like {@link CAST_SHADOW_PARAM}. */
const RECEIVE_SHADOW_PARAM: FXParamMeta = {
  kind: "structural",
  type: "flag",
  default: false,
};

export const RENDER_RECEIVE_SHADOW_PARAM = "receiveShadow";

/** An emitter's render sink's Draw Particles flag: off, the particles are simulated but not drawn,
 *  for an emitter shown by its trail or ribbon alone. Defaults on (see {@link readRenderSinkConfig}). */
const DRAW_PARTICLES_PARAM: FXParamMeta = {
  kind: "structural",
  type: "flag",
  default: true,
};

export const RENDER_DRAW_PARTICLES_PARAM = "drawParticles";

/**
 * Request to also compile the behavior graph to the GPU kernel. A JS-only construct falls back to
 * JS silently, and the GPU artifact runs only on the Standard tier. On unless explicitly false.
 */
const TRY_GPU_SIMULATION_PARAM: FXParamMeta = {
  kind: "structural",
  type: "flag",
  default: true,
};

export const SPAWN_TRY_GPU_SIMULATION_PARAM = "tryGpuSimulation";

/**
 * The space the emitter's particles and every value of its graphs are in: the world, or the
 * emitter's own frame (they move, turn and scale with it).
 */
const SIMULATION_SPACE_OPTIONS: readonly FXSimulationSpace[] = ["world", "emitter"];

const SIMULATION_SPACE_PARAM: FXParamMeta = {
  kind: "structural",
  type: "enum",
  options: SIMULATION_SPACE_OPTIONS,
  default: "world",
};

export const SPAWN_SIMULATION_SPACE_PARAM = "simulationSpace";

/** Normalizes an unknown `simulationSpace` parameter value to a known space. */
function coerceSimulationSpace(value: unknown): FXSimulationSpace {
  return (SIMULATION_SPACE_OPTIONS as readonly unknown[]).includes(value)
    ? (value as FXSimulationSpace)
    : "world";
}

/** Default expected particle count of a new emitter. */
const DEFAULT_EXPECTED_CAPACITY = 256;

/**
 * Fixed ring capacity of the emitter on both backends. A birth into a full ring overwrites the
 * particle at the cursor. Declared with kind "value" because FXParamSpec has no structural numeric
 * variant, so EmitterView tracks rebuilds itself.
 */
const EXPECTED_CAPACITY_PARAM: FXParamMeta = {
  kind: "value",
  type: "float",
  default: DEFAULT_EXPECTED_CAPACITY,
  min: 1,
  step: 1,
};

export const SPAWN_EXPECTED_CAPACITY_PARAM = "expectedCapacity";

/** A positive whole particle count, defaulting on anything else (missing, fractional, <= 0). */
function coerceExpectedCapacity(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : DEFAULT_EXPECTED_CAPACITY;
}

/** The spawn graph's runtime config: the GPU-simulation opt-in, the emitter's buffer capacity and
 *  the space it simulates in. */
export interface SpawnSinkConfig {
  readonly tryGpuSimulation: boolean;
  readonly expectedCapacity: number;
  readonly simulationSpace: FXSimulationSpace;
}

/**
 * Reads the spawn sink parameters. Sinks start with empty parameters, so only an explicit `false`
 * turns the GPU flag off.
 */
export function readSpawnSinkConfig(behaviorGraph: EditorGraph): SpawnSinkConfig {
  const spawn = behaviorGraph.nodes[SPAWN_SINK_ID]?.parameters;
  return {
    tryGpuSimulation: spawn?.[SPAWN_TRY_GPU_SIMULATION_PARAM] !== false,
    expectedCapacity: coerceExpectedCapacity(spawn?.[SPAWN_EXPECTED_CAPACITY_PARAM]),
    simulationSpace: coerceSimulationSpace(spawn?.[SPAWN_SIMULATION_SPACE_PARAM]),
  };
}

/** The render graph's runtime config: geometry source, render mode, sort toggle, shadow flags, and
 *  whether an emitter draws its particles at all. */
export interface RenderSinkConfig {
  readonly geometry: GeometrySource;
  readonly renderMode: RenderMode;
  readonly sortInterval: number;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
  /** Always true on a mesh, whose sink has no such flag. */
  readonly drawParticles: boolean;
}

/** Reads a render graph's reserved-node parameters into a {@link RenderSinkConfig} for `host`; a
 *  missing/blank node falls back to every parameter's default (Draw Particles on: only an explicit
 *  `false` turns it off). */
export function readRenderSinkConfig(
  renderGraph: EditorGraph,
  host: RenderHost = DEFAULT_RENDER_HOST,
): RenderSinkConfig {
  const surface = renderGraph.nodes[RENDER_SINK_ID]?.parameters;
  return {
    geometry: coerceGeometrySource(surface, host),
    renderMode: coerceRenderMode(surface?.[RENDER_MODE_PARAM_KEY]),
    sortInterval: coerceSortInterval(surface?.[RENDER_SORT_INTERVAL_PARAM]),
    castShadow: surface?.[RENDER_CAST_SHADOW_PARAM] === true,
    receiveShadow: surface?.[RENDER_RECEIVE_SHADOW_PARAM] === true,
    drawParticles: surface?.[RENDER_DRAW_PARTICLES_PARAM] !== false,
  };
}

/** The variants a render graph of `host` draws (see {@link drawnGeometryVariants}). */
export function renderGraphVariants(
  renderGraph: EditorGraph,
  host: RenderHost = DEFAULT_RENDER_HOST,
): readonly GeometryVariant[] {
  return drawnGeometryVariants(readRenderSinkConfig(renderGraph, host).geometry);
}

const DEFAULT_TRAIL_FRAMES = 16;
const DEFAULT_TRAIL_INTERVAL = 0.03;
/** The shortest sample interval offered, in seconds - below a frame it only repeats points. */
const MIN_TRAIL_INTERVAL = 0.001;

/** The trail sink's history length in recorded points per particle. Structural: it sizes the
 *  history buffer, so a change rebuilds the trail. */
const TRAIL_FRAMES_PARAM: FXParamMeta = {
  kind: "value",
  type: "float",
  default: DEFAULT_TRAIL_FRAMES,
  min: 2,
  max: FX_TRAIL_MAX_FRAMES,
  step: 1,
};

export const TRAIL_FRAMES_PARAM_KEY = "trailFrames";

/** The trail sink's seconds between two recorded points - with the length, how long the trail is. */
const TRAIL_INTERVAL_PARAM: FXParamMeta = {
  kind: "value",
  type: "float",
  default: DEFAULT_TRAIL_INTERVAL,
  min: MIN_TRAIL_INTERVAL,
  step: 0.005,
};

export const TRAIL_INTERVAL_PARAM_KEY = "trailInterval";

/** A whole history length in `[2, FX_TRAIL_MAX_FRAMES]`, defaulting on anything unreadable. */
function coerceTrailFrames(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) {
    return DEFAULT_TRAIL_FRAMES;
  }
  return Math.min(FX_TRAIL_MAX_FRAMES, Math.max(2, Math.floor(parsed)));
}

/** A sample interval clamped to at least {@link MIN_TRAIL_INTERVAL} seconds (like
 *  {@link coerceTrailFrames}, a too-small value clamps), defaulting on anything unreadable. */
function coerceTrailInterval(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? Math.max(MIN_TRAIL_INTERVAL, parsed) : DEFAULT_TRAIL_INTERVAL;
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
const RIBBON_UV_PARAM: FXParamMeta = {
  kind: "structural",
  type: "enum",
  options: RIBBON_UV_OPTIONS,
  default: DEFAULT_RIBBON_UV,
};

export const RIBBON_UV_PARAM_KEY = "ribbonUV";

/** The ribbon sink's particles per repeat of `p_uv.x`, in the tile mode. */
const RIBBON_TILE_PARAM: FXParamMeta = {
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
const RIBBON_HEAD_PARAM: FXParamMeta = {
  kind: "structural",
  type: "flag",
  default: false,
};

export const RIBBON_HEAD_PARAM_KEY = "ribbonHead";

/** The ribbon sink's Section choices: off, or particles per section, a power of two. */
const RIBBON_SECTION_OFF = "off";
const RIBBON_SECTION_OPTIONS: readonly string[] = [
  RIBBON_SECTION_OFF,
  ...[2, 4, 8, 16, 32, 64, 128, 256].map(String),
];

/**
 * The ribbon sink's Section: particles per ribbon, the ribbon breaking before every particle whose
 * id is a multiple of it, or off. Structural: it is fixed when the ribbon is built.
 */
const RIBBON_SECTION_PARAM: FXParamMeta = {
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
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? Math.max(1, Math.floor(parsed)) : DEFAULT_RIBBON_TILE;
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
  const readers: { readonly [H in StripHost]: (graph: EditorGraph) => StripSinkConfigs[H] } = {
    trail: readTrailSinkConfig,
    ribbon: readRibbonSinkConfig,
  };
  return readers[host](graph);
}

/** What a strip's runtime options take from its sink config, besides its render artifact. */
export type StripRuntimeFields = { readonly [K in StripHost]: Omit<FXStripOptions[K], "render"> };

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

/** Reads a ribbon graph's surface-sink parameters into a {@link RibbonSinkConfig}. */
export function readRibbonSinkConfig(ribbonGraph: EditorGraph): RibbonSinkConfig {
  const surface = ribbonGraph.nodes[RENDER_SINK_ID]?.parameters;
  return {
    renderMode: coerceRenderMode(surface?.[RENDER_MODE_PARAM_KEY]),
    uv:
      surface?.[RIBBON_UV_PARAM_KEY] === "tile"
        ? { mode: "tile", particles: coerceRibbonTile(surface[RIBBON_TILE_PARAM_KEY]) }
        : { mode: "stretch" },
    // Off unless set: a sink is created with an empty parameters bag.
    head: surface?.[RIBBON_HEAD_PARAM_KEY] === true,
    section: coerceRibbonSection(surface?.[RIBBON_SECTION_PARAM_KEY]),
  };
}

/**
 * Metadata for a reserved sink: inputs are the target's output slots, no outputs. Not in
 * `NODE_PALETTE`; resolved by `metaForNode` so the canvas renders a sink like any node.
 */
export interface SinkMetaOptions {
  /** Surface sink only: the render mode, which gates the additivity / alphaThreshold sockets. */
  readonly renderMode?: RenderMode;
  /** Surface sink only: which render entity, gating the `particleTransform` slot and `sortInterval`
   *  parameter. @defaultValue `"particle"` */
  readonly renderHost?: RenderHost;
  /** Behavior sinks only: the graph's declared attributes, appended as `attr:<name>` slots. */
  readonly attributes?: readonly EditorAttribute[];
  /** Update sink only: its declared signals, appended as `signal:<name>` slots. */
  readonly signals?: readonly string[];
  /** Surface sink only: the content library's current mesh asset names, appended to the Geometry
   *  parameter's options as `"mesh:<name>"` choices. @defaultValue `[]` */
  readonly meshAssetNames?: readonly string[];
  /** Surface sink only: whether its geometry is variants, which shows the `variant` slot and the
   *  list of variants on a particle emitter's sink. @defaultValue `false` */
  readonly variants?: boolean;
}

export function sinkMeta(type: string, options: SinkMetaOptions = {}): FXNodeMeta {
  const attributeSockets = (options.attributes ?? []).map(attributeSocket);
  if (type === SPAWN_SINK_TYPE) {
    return {
      type,
      category: "spawn",
      domain: "behavior",
      inputs: [...SPAWN_SINK_BUILTINS, ...attributeSockets],
      outputs: [],
      params: {
        [SPAWN_TRY_GPU_SIMULATION_PARAM]: TRY_GPU_SIMULATION_PARAM,
        [SPAWN_EXPECTED_CAPACITY_PARAM]: EXPECTED_CAPACITY_PARAM,
        [SPAWN_SIMULATION_SPACE_PARAM]: SIMULATION_SPACE_PARAM,
      },
      reads: [],
    };
  }
  if (type === UPDATE_SINK_TYPE) {
    return {
      type,
      category: "spawn",
      domain: "behavior",
      inputs: [
        ...UPDATE_SINK_BUILTINS,
        ...attributeSockets,
        ...(options.signals ?? []).map(signalSocket),
      ],
      outputs: [],
      params: {},
      reads: [],
    };
  }
  const host = options.renderHost ?? DEFAULT_RENDER_HOST;
  const isMesh = host === "mesh";
  if (isStripHost(host)) {
    return {
      type: RENDER_SINK_TYPE,
      category: "source",
      domain: "render",
      inputs: renderSinkInputsFor(options.renderMode ?? DEFAULT_RENDER_MODE, host, false),
      outputs: [],
      params:
        host === "trail"
          ? {
              [RENDER_MODE_PARAM_KEY]: RENDER_MODE_PARAM,
              [TRAIL_FRAMES_PARAM_KEY]: TRAIL_FRAMES_PARAM,
              [TRAIL_INTERVAL_PARAM_KEY]: TRAIL_INTERVAL_PARAM,
            }
          : {
              [RENDER_MODE_PARAM_KEY]: RENDER_MODE_PARAM,
              [RIBBON_UV_PARAM_KEY]: RIBBON_UV_PARAM,
              [RIBBON_TILE_PARAM_KEY]: RIBBON_TILE_PARAM,
              [RIBBON_HEAD_PARAM_KEY]: RIBBON_HEAD_PARAM,
              [RIBBON_SECTION_PARAM_KEY]: RIBBON_SECTION_PARAM,
            },
      reads: [],
    };
  }
  const geometry = geometryParam(options.meshAssetNames ?? [], !isMesh);
  const variants = !isMesh && options.variants === true;
  return {
    type: RENDER_SINK_TYPE,
    category: "source",
    domain: "render",
    inputs: renderSinkInputsFor(options.renderMode ?? DEFAULT_RENDER_MODE, host, variants),
    outputs: [],
    // A mesh has no runtime emitter, so no camera depth-sort parameter. Both hosts carry the shadow flags.
    params: isMesh
      ? {
          [RENDER_MODE_PARAM_KEY]: RENDER_MODE_PARAM,
          geometry,
          [RENDER_CAST_SHADOW_PARAM]: CAST_SHADOW_PARAM,
          [RENDER_RECEIVE_SHADOW_PARAM]: RECEIVE_SHADOW_PARAM,
        }
      : {
          [RENDER_DRAW_PARTICLES_PARAM]: DRAW_PARTICLES_PARAM,
          [RENDER_MODE_PARAM_KEY]: RENDER_MODE_PARAM,
          geometry,
          [RENDER_SORT_INTERVAL_PARAM]: SORT_INTERVAL_PARAM,
          [RENDER_CAST_SHADOW_PARAM]: CAST_SHADOW_PARAM,
          [RENDER_RECEIVE_SHADOW_PARAM]: RECEIVE_SHADOW_PARAM,
        },
    ...(variants
      ? { customParams: [{ key: RENDER_VARIANTS_PARAM, kind: "mesh-variants", required: false }] }
      : {}),
    reads: [],
  };
}
