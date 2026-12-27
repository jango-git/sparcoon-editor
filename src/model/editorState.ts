/**
 * State is split into `source` and `derived`.
 *
 * - `source` is what the user authored. It is saved and is the only part in the undo history.
 * - `derived` is computed from `source`, never saved, never in history, and recomputed by the
 * pipeline on every structural edit.
 */

import type {
  FXEmissionBasis,
  FXKeyEase,
  FXParticleEventType,
  FXQualityLevel,
  FXSpawnAction,
} from "sparcoon";

import type { EditorGraph } from "../domain/graphModel";
import type { SpriteSheetSettings } from "../domain/spriteSheet";
import type { FXCompilerError } from "../engine/core/compiler/FXCompilerError";
import type { FXGraphSnapshotData } from "../engine/core/live/FXSnapshotData";
import type { FXCurveData } from "../engine/core/nodes/FXParamSpec";
import type {
  EnvironmentAsset,
  MeshAsset,
  PaletteSwatch,
  SceneAsset,
  TextureAsset,
  VolumeAsset,
} from "./assets";
import { authoredGraphs } from "./graphSlots";
import type { ObjectOperations } from "./objectOperations";
import type { Transform, TransformChannel, TransformTrack } from "./transform";

/** One baked keyframe: a Timeline Value's value at a point in time (seconds on the timeline). */
export interface Keyframe {
  /** Stable id, so the timeline can select, move and inspect a key across edits. */
  readonly id: string;
  readonly time: number;
  readonly value: number | readonly number[];
  /** The curve from this key to the next (the runtime's own); linear when absent. */
  readonly ease?: FXKeyEase;
}

/**
 * The keyframes for one animated Timeline Value, keyed by the value's **param name** (the same
 * name that derives its uniform/binding slot). Keys are kept sorted by `time`. Authoring data only -
 * it never reaches the compiler; `TimelineDispatcher` samples it each frame and scrubs the value
 * into the running emitter.
 *
 * Whether a name is "live" is entity-level metadata (`EmitterDoc.liveParams`), not a track field -
 * a track's existence here is purely "does this param have keyframes", independent of liveness.
 */
export interface AnimationTrack {
  readonly name: string;
  readonly keys: readonly Keyframe[];
}

/** A rate curve with no points: a patch carrying it removes the play's curve. */
export const NO_RATE_CURVE: FXCurveData = { points: [] };

/**
 * The runtime's `FXSpawnAction`, a play's rate curve held as authored. `burst` spawns `count`
 * particles at once. `play` emits `rate` particles per second, or per world unit the emitter
 * travels with `over: "distance"` (timeline events only), for `duration` seconds (`0` means no
 * end, timeline events only). Over a duration above 0 its rate is multiplied by `rateCurve`, the
 * curve's positions `0` to `1` laid over the duration. The export bakes it to the runtime's
 * `FXRateCurve`.
 */
export type SpawnAction = BurstAction | PlayAction;

/** The `over` field a play counting per `over` carries: none for `"time"` (see {@link SpawnAction}). */
export function emissionBasisField(over: FXEmissionBasis): { readonly over?: FXEmissionBasis } {
  return over === "time" ? {} : { over };
}
export type BurstAction = Extract<FXSpawnAction, { readonly kind: "burst" }>;
export type PlayAction = Omit<Extract<FXSpawnAction, { readonly kind: "play" }>, "rateCurve"> & {
  readonly rateCurve?: FXCurveData;
};

/**
 * A timeline **spawn event** on one emitter: its action, fired as the playhead crosses `time`.
 * Events carry an `id` so they can be retimed and edited in place.
 */
export interface BurstEvent extends BurstAction {
  readonly id: string;
  readonly time: number;
}

export interface PlayEvent extends PlayAction {
  readonly id: string;
  readonly time: number;
}

export type TimelineEvent = BurstEvent | PlayEvent;

/** What a reaction holds besides its action: its id, its source and which of the source's
 *  particle events fires it. */
interface ReactionTrigger {
  readonly id: string;
  /** The id of the emitter whose particles' births, deaths or signals fire it. */
  readonly source: string;
  readonly on: FXParticleEventType;
}

/**
 * A **reaction** on one emitter: its action, fired at every birth, death or signal of the `source`
 * emitter's particles, from where the particle was then (the runtime's `connectReaction`).
 * Not on the time axis. A play here always has a finite duration, and the reactions of a scene
 * never form a cycle, whatever events they fire on (see domain/reactions.ts).
 */
export interface BurstReaction extends BurstAction, ReactionTrigger {}

/** A reaction's play counts over time only: it spawns from where a particle was born or died,
 *  which does not move. */
export interface PlayReaction extends Omit<PlayAction, "over">, ReactionTrigger {}

export type Reaction = BurstReaction | PlayReaction;

/**
 * One emitter object in the scene. Each emitter owns its **own** pair of authored
 * graphs (render + behavior) and its emitter-level settings - the graph editor edits
 * the active emitter's pair, and the preview drives one runtime emitter per doc.
 */
export interface EmitterDoc {
  readonly id: string;
  readonly name: string;
  readonly renderGraph: EditorGraph;
  readonly behaviorGraph: EditorGraph;
  /** Trail graph, compiled against the trail target. Omitted when the emitter has no trail. */
  readonly trailGraph?: EditorGraph;
  /**
   * The emitter's ribbon graph - a band through its particles in the order they were born. A
   * render-kind graph compiled against the ribbon target; omitted when the emitter has no ribbon,
   * like {@link trailGraph}.
   */
  readonly ribbonGraph?: EditorGraph;
  /** This emitter's animation tracks (one per animated Timeline Value); the timeline shows them. */
  readonly tracks: readonly AnimationTrack[];
  /** This emitter's timeline spawn events (burst / play), sorted by time; the timeline drives them. */
  readonly events: readonly TimelineEvent[];
  /**
   * What this emitter spawns when other emitters' particles are born or die. With {@link events}, the only
   * things that make an emitter spawn - a fresh emitter is idle until one fires.
   */
  readonly reactions: readonly Reaction[];
  /** The emitter's local transform (relative to the VFX group), edited by the preview gizmo. */
  readonly transform: Transform;
  /** Keyframes animating this emitter's transform channels (position / rotation / scale). */
  readonly transformTracks: readonly TransformTrack[];
  /**
   * Transform channels excluded from the TS export and left for the consumer to pose directly
   * through the exported effect's `getEmitter`/`getMesh`.
   * Independent of `transformTracks` - a channel can be live with or without keyframes (any
   * keyframes just never reach the export), so marking/unmarking never depends on track existence.
   */
  readonly liveChannels: readonly TransformChannel[];
  /** Timeline Value names excluded from the export and driven only through `setEmitterParam`/
   * `setMeshParam` instead. See {@link liveChannels} - independent of `tracks`. */
  readonly liveParams: readonly string[];
  /**
   * Spawn events are played in the editor only. The export ships none, and host code spawns through
   * `getEmitter(name).burst` or `play`. Omitted (not `false`) when off.
   */
  readonly liveEvents?: true;
  /** Hidden in the preview + outline. Editor-only - never affects the TS export. */
  readonly hidden?: boolean;
  /** See {@link EntityMinQuality}. Omitted when shown at every level. */
  readonly minQuality?: EntityMinQuality;
}

/**
 * The lowest quality level an emitter or mesh is shown at (the runtime's `minQuality`): from
 * `"medium"`, or only at `"high"`. An effect the game creates below it does not build the entity.
 */
export type EntityMinQuality = Exclude<FXQualityLevel, "low">;

/** `entity` shown from `level` on: `minQuality` omitted for `"low"`, every level. */
export function withMinQuality<T extends { readonly minQuality?: EntityMinQuality }>(
  entity: T,
  level: FXQualityLevel,
): T {
  return level === "low" ? withoutMinQuality(entity) : { ...entity, minQuality: level };
}

function withoutMinQuality<T extends { readonly minQuality?: EntityMinQuality }>({
  minQuality: _minQuality,
  ...rest
}: T): T {
  return rest as T;
}

/**
 * Every graph an emitter authors: render, behavior, and the trail and ribbon when it has them - one parameter
 * namespace across all of them (a Timeline Value name drives every graph that declares it).
 */
export function emitterGraphs(emitter: EmitterDoc): readonly EditorGraph[] {
  return authoredGraphs(emitter).map(({ graph }) => graph);
}

/** Every graph a mesh authors: its render graph. */
export function meshGraphs(mesh: VfxMeshDoc): readonly EditorGraph[] {
  return [mesh.renderGraph];
}

/**
 * The single group that owns every emitter in the scene, with a transform and transform tracks so
 * the whole effect can be posed and animated as one unit.
 *
 * It has no `liveChannels` because all three transform channels are always live (`entity.kind ===
 * "vfx"` is special-cased in `setLiveChannel` and in the exporter's root specification). It has no
 * `name` either, because it shows the project name (`SourceState.name`, via `projectDisplayName`).
 */
export interface VfxDoc {
  readonly id: string;
  readonly transform: Transform;
  readonly transformTracks: readonly TransformTrack[];
}

/**
 * A mesh with a render graph and no simulation: no behavior graph, attributes, spawn settings or
 * spawn events. It renders one primitive (chosen by the surface sink's Geometry param) and is posed
 * by its transform. It can animate render-graph params through `tracks`.
 */
export interface VfxMeshDoc {
  readonly id: string;
  readonly name: string;
  readonly renderGraph: EditorGraph;
  /** Animation tracks for this mesh's render-graph Timeline Values (the timeline shows them). */
  readonly tracks: readonly AnimationTrack[];
  /** The mesh's local transform (relative to the VFX group), edited by the preview gizmo. */
  readonly transform: Transform;
  /** Keyframes animating this mesh's transform channels (position / rotation / scale). */
  readonly transformTracks: readonly TransformTrack[];
  /** See {@link EmitterDoc.liveChannels}. */
  readonly liveChannels: readonly TransformChannel[];
  /** See {@link EmitterDoc.liveParams}. */
  readonly liveParams: readonly string[];
  /** Hidden in the preview + outline. Editor-only - never affects the TS export. */
  readonly hidden?: boolean;
  /** See {@link EntityMinQuality}. Omitted when shown at every level. */
  readonly minQuality?: EntityMinQuality;
}

/** Which kind of object the shared graph editor currently targets (its render/behavior graphs). */
export type GraphOwnerKind = "emitter" | "vfxMesh";

/**
 * The scene: the VFX group, its emitters and VFX meshes, and which object the editor targets for
 * graph editing (`activeGraphKind` + `activeEmitterId`/`activeMeshId`; see {@link resolveGraphOwner}).
 */
export interface SceneModel {
  readonly vfx: VfxDoc;
  readonly emitters: readonly EmitterDoc[];
  readonly activeEmitterId?: string | undefined;
  readonly meshes: readonly VfxMeshDoc[];
  readonly activeMeshId?: string | undefined;
  readonly activeGraphKind: GraphOwnerKind;
}

/** A reference to the active graph owner: which emitter or VFX mesh the shared canvas edits. */
export interface GraphOwnerRef {
  readonly kind: GraphOwnerKind;
  readonly id: string;
}

/**
 * Resolves which owner the shared graph canvas edits: the `activeMeshId` mesh when `activeGraphKind`
 * names one that still exists, else the active emitter (falling back to the first when the id is
 * stale), else - in a scene of meshes only - the active or first mesh. `undefined` only for a scene
 * with no object at all, which the commands never leave. The single resolver every read (selectors)
 * and write (graph commands) path shares, so none can target a different owner than another.
 */
export function resolveGraphOwner(scene: SceneModel): GraphOwnerRef | undefined {
  if (scene.activeGraphKind === "vfxMesh") {
    const mesh = scene.meshes.find((candidate) => candidate.id === scene.activeMeshId);
    if (mesh !== undefined) {
      return { kind: "vfxMesh", id: mesh.id };
    }
  }
  const emitterId = scene.emitters.some((emitter) => emitter.id === scene.activeEmitterId)
    ? scene.activeEmitterId
    : scene.emitters[0]?.id;
  if (emitterId !== undefined) {
    return { kind: "emitter", id: emitterId };
  }
  const meshId =
    scene.meshes.find((candidate) => candidate.id === scene.activeMeshId)?.id ??
    scene.meshes[0]?.id;
  return meshId !== undefined ? { kind: "vfxMesh", id: meshId } : undefined;
}

/**
 * Whether one of the scene's objects (an emitter or a VFX mesh) may be removed: any may, as long
 * as one is left - an effect of meshes only, or emitters only, is fine; an empty one is not.
 */
export function canRemoveObject(scene: SceneModel): boolean {
  return scene.emitters.length + scene.meshes.length > 1;
}

/** Scene-wide timeline settings (authored). One shared playhead runs over `[0, duration)`. */
export interface TimelineState {
  /** Total timeline length in seconds; playback loops back to 0 at the end, unless `loop` is off. */
  readonly duration: number;
  /** Frame rate: the caret, keyframes and events snap to this frame grid (frames/second). */
  readonly fps: number;
  /**
   * Whether the effect loops (seamlessly, in the preview and the export alike) or plays once and
   * holds its last frame - the exported effect then dispatches `"finished"` at the end.
   */
  readonly loop: boolean;
}

/** The authored document - the only thing persisted and versioned by history. */
export interface SourceState {
  /** The project's display name; the export filename derives from it, and it round-trips in the file. */
  readonly name: string;
  /** Present when the TypeScript export keeps the author's numbers and curves out of the Standard
   *  tier's shader code, so that emitters of the same structure share one GPU program. */
  readonly sharedPrograms?: true;
  /** Present when the TypeScript export runs on WebGL2 only: it has no Baseline shaders, and no CPU
   *  simulation for the emitters that every WebGL2 GPU simulates. */
  readonly webgl2Only?: true;
  readonly scene: SceneModel;
  /** The texture library (raster images), addressable by Texture nodes. */
  readonly assets: readonly TextureAsset[];
  /** The HDRI environment library (hdr); listed in the content sheet, not node-referenced. */
  readonly environments: readonly EnvironmentAsset[];
  /** The `name` of the environment currently driving the viewport background/light probe, or
   *  `undefined` for manual Sun + Hemisphere lighting. */
  readonly activeEnvironmentName: string | undefined;
  /** The preview-scene library (GLB); listed in the content sheet, not node-referenced. */
  readonly scenes: readonly SceneAsset[];
  /** The scene drawn around the effect: a {@link BUILT_IN_SCENE_NAMES} entry or a `scenes` name. */
  readonly activeSceneName: string;
  /** The GLB mesh-asset library - geometries and surfaces nodes sample. */
  readonly meshAssets: readonly MeshAsset[];
  /** The volume-asset library - 3D textures baked from mesh assets, which nodes sample. */
  readonly volumeAssets: readonly VolumeAsset[];
  /** The saved-color palette, offered as quick picks by every color picker's palette panel (see
   *  `ui/components/paletteAccess.ts`); never node-referenced, and has no library screen of its
   *  own - the picker is the only place it is listed or managed. */
  readonly palette: readonly PaletteSwatch[];
  /** Scene-wide timeline settings (length); the per-emitter tracks live on each emitter. */
  readonly timeline: TimelineState;
  /** What the sprite sheet bake is set to, once it was opened and changed or run. */
  readonly spriteSheet?: SpriteSheetSettings;
}

/** The project name, or "Effect" when blank. */
export function projectDisplayName(name: string): string {
  const trimmed = name.trim();
  return trimmed === "" ? "Effect" : trimmed;
}

/** Outcome of the last live-apply, surfaced to the UI (e.g. to show errors). */
export interface LiveApplyStatus {
  readonly status: "recompiled" | "rebound" | "invalid";
  readonly messages: readonly string[];
  /**
   * The structured, node-attributed problems behind `messages`, when the failure is
   * attributable to specific nodes. Drives the canvas's per-node error highlight; empty
   * when the graph is valid or the failure has no node to blame (e.g. a graph blocked by
   * the *other* graph, or a codegen fault with no `nodeId`).
   */
  readonly errors?: readonly FXCompilerError[];
  /**
   * Problems that do not stop the graph from running here but may elsewhere or surprise its
   * author (a GPU tier's tighter limits, a mesh blind to its own transform) - shown apart from
   * `messages`, on a valid graph too.
   */
  readonly warnings?: readonly string[];
}

/** Everything computed from `source`; discarded and rebuilt, never persisted. */
export interface DerivedState {
  renderSnapshot?: FXGraphSnapshotData;
  behaviorSnapshot?: FXGraphSnapshotData;
  renderStatus?: LiveApplyStatus;
  behaviorStatus?: LiveApplyStatus;
  /** The active emitter's trail graph; both `undefined` when it has no trail - written every
   *  recompute, so a trail that went away (or another owner's) never lingers. */
  trailSnapshot?: FXGraphSnapshotData | undefined;
  trailStatus?: LiveApplyStatus | undefined;
  /** The active emitter's ribbon graph, as {@link trailSnapshot} for its trail. */
  ribbonSnapshot?: FXGraphSnapshotData | undefined;
  ribbonStatus?: LiveApplyStatus | undefined;
  /** What every emitter's and mesh's compiled graphs compute, by its id: each graph's last
   *  successful compile, so an invalid edit keeps the numbers it had. */
  operations?: ReadonlyMap<string, ObjectOperations> | undefined;
}

/** The whole editor state. */
export interface EditorState {
  source: SourceState;
  derived: DerivedState;
}
