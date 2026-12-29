/**
 * The parameters of the reserved sink nodes (behavior's `$spawn`/`$update`, render's `$out`) and
 * how each sink's `FXNodeMeta` is derived from the engine's own targets - so the editor's sink
 * sockets/params never drift from what the engine actually accepts.
 */

import type { FXSimulationSpace } from "sparcoon";

import {
  FX_KILL_SLOT,
  killSlotOutput,
  signalSlot,
} from "../engine/behavior/FXKernelLifecycle.Internal";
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
import { parseFiniteNumber } from "../util/guards";
import {
  coerceGeometrySource,
  drawnGeometryVariants,
  geometryParam,
  type GeometrySource,
  type GeometryVariant,
  RENDER_VARIANTS_PARAM,
} from "./geometrySource";
import type { EditorAttribute, EditorGraph } from "./graphModel";
import {
  coerceRenderMode,
  DEFAULT_RENDER_MODE,
  RENDER_MODE_PARAM,
  RENDER_MODE_PARAM_KEY,
  type RenderMode,
} from "./renderMode";
import {
  DEFAULT_RENDER_HOST,
  isStripHost,
  RENDER_SINK_ID,
  RENDER_SINK_TYPE,
  type RenderHost,
  SPAWN_SINK_ID,
  SPAWN_SINK_TYPE,
  UPDATE_SINK_ID,
  UPDATE_SINK_TYPE,
} from "./sinkIdentity";
import {
  RIBBON_HEAD_PARAM,
  RIBBON_HEAD_PARAM_KEY,
  RIBBON_SECTION_PARAM,
  RIBBON_SECTION_PARAM_KEY,
  RIBBON_TILE_PARAM,
  RIBBON_TILE_PARAM_KEY,
  RIBBON_UV_PARAM,
  RIBBON_UV_PARAM_KEY,
  TRAIL_FRAMES_PARAM,
  TRAIL_FRAMES_PARAM_KEY,
  TRAIL_INTERVAL_PARAM,
  TRAIL_INTERVAL_PARAM_KEY,
} from "./stripSinks";

export { signalNameOf, signalSlot } from "../engine/behavior/FXKernelLifecycle.Internal";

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
  return Math.max(0, Math.floor(parseFiniteNumber(value) ?? 0));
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
  const count = parseFiniteNumber(value) ?? 0;
  return count >= 1 ? Math.floor(count) : DEFAULT_EXPECTED_CAPACITY;
}

/** How many times a birth its Kill rejects is drawn before it stays killed. */
const TRIES_OPTIONS = ["1", "2", "4", "8", "16"] as const;

const TRIES_PARAM: FXParamMeta = {
  kind: "structural",
  type: "enum",
  options: TRIES_OPTIONS,
  default: "1",
};

export const SPAWN_TRIES_PARAM = "tries";

/** The tries a birth takes in `behaviorGraph`: one when nothing is wired to the spawn sink's Kill. */
function birthTriesOf(behaviorGraph: EditorGraph): number {
  const isRejected = behaviorGraph.outputBindings.some(
    (binding) => binding.slot === FX_KILL_SLOT && binding.phase === "spawn",
  );
  const authored = behaviorGraph.nodes[SPAWN_SINK_ID]?.parameters[SPAWN_TRIES_PARAM];
  const option = TRIES_OPTIONS.find((tries) => tries === String(authored));
  return isRejected && option !== undefined ? Number(option) : 1;
}

/** The spawn graph's runtime config: the GPU-simulation opt-in, the emitter's buffer capacity, the
 *  space it simulates in and how many tries a birth takes. */
export interface SpawnSinkConfig {
  readonly tryGpuSimulation: boolean;
  readonly expectedCapacity: number;
  readonly simulationSpace: FXSimulationSpace;
  readonly birthTries: number;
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
    birthTries: birthTriesOf(behaviorGraph),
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

/** What the sockets and parameters of a sink depend on besides its type. */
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

/**
 * Metadata for a reserved sink: inputs are the target's output slots, no outputs. Not in
 * `NODE_PALETTE`; resolved by `metaForNode` so the canvas renders a sink like any node.
 */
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
        [SPAWN_TRIES_PARAM]: TRIES_PARAM,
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
