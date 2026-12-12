/**
 * The programmatic editor API for agents, published as `window.sparcoon`. An agent drives a
 * (usually headless) browser on its own copy of the editor and calls this through e.g.
 * `page.evaluate`. Every input and every return value is plain JSON; errors are
 * {@link AgentError}s with the code in the message.
 *
 * - Every edit goes through the editor's own commands, so undo, autosave, recompiling and the UI
 *   follow it as they follow a hand edit.
 * - Top-level edits (`scene`, `graph(...)`, `timeline`) are one undo step each;
 *   `edit((transaction) => ...)` makes a whole body one step, all or nothing.
 * - A graph edit makes that graph's owner the active one, like a click on it in the editor.
 * - `arrange()` and `comment()` measure a graph's cards on the live canvas, so they show that graph.
 * - Reads are synchronous, except `status()`, `preview.capture*()`, `assets.add()`,
 *   `assets.bakeVolume()` and the `project` loads - those wait for the editor (a recompute, a
 *   decode, a bake, a fetch) and return a Promise to await.
 */

import type { Object3D } from "three";

import type { SceneEntity } from "../model/entity";
import type { Store } from "../model/store";
import type { TransportStore } from "../model/transport";
import type { AssetDecodes } from "../render/assetDecodes";
import type { SceneCoordinator } from "../render/sceneCoordinator";
import type { GizmoSettingsStore } from "../settings/gizmoSettings";
import type { PreviewSettingsStore } from "../settings/previewSettings";
import type { PreviewQualityState } from "../ui/previewQuality";
import type { ViewportCamera } from "../ui/viewportCamera";
import { type AssetsApi, createAssetsApi } from "./assets";
import { type CatalogApi, createCatalogApi } from "./catalog";
import { createEditApi, type EditApi } from "./editApi";
import { createPreviewApi, type PreviewApi } from "./preview";
import { createProjectApi, type ProjectApi } from "./project";
import { arrangeOwnerGraph, commentOwnerGraph, type ShowGraph } from "./shownGraph.Internal";
import { readStatus } from "./status.Internal";
import { liveSession, runTransaction, stagedSession } from "./transaction.Internal";
import type { StatusView } from "./views";

export { AgentError, type AgentErrorCode } from "./errors";

/** Bumped on a breaking change to this surface. */
const AGENT_API_VERSION = 4;

export interface SparcoonAgentApi extends EditApi {
  readonly version: number;
  readonly catalog: CatalogApi;
  readonly assets: AssetsApi;
  readonly project: ProjectApi;
  readonly preview: PreviewApi;
  /** Runs `body` as one transaction: one undo step, nothing applied if it throws. Sync only. */
  edit<T>(body: (transaction: EditApi) => T): T;
  /** Returns whether there was anything to undo. */
  undo(): boolean;
  /** Returns whether there was anything to redo. */
  redo(): boolean;
  /**
   * Compile status of the active owner, or of `ownerId` after focusing it. Waits for the
   * recompute the last edit scheduled and the asset decodes, so await it, since a Promise inside a
   * returned object serializes to `{}`. A VFX mesh reports no `behavior`.
   */
  status(ownerId?: string): Promise<StatusView>;
  /**
   * Auto-arranges `ownerId`'s `graph`, as the graph's Arrange button does: columns from inputs to
   * the sinks, every wire at right angles (routes rebuilt), each comment laid out as one block round
   * the cards it holds and a comment holding none dropped. One undo step. It
   * lays the graph out from its cards as drawn, so the editor shows that graph afterwards; not
   * available inside `edit()`.
   */
  arrange(ownerId: string, graph: string): void;
  /**
   * Gathers `members` of `ownerId`'s `graph` into a new comment headed `text` and returns its id.
   * They move below the rest of the graph, side by side, and the comment is framed round them, so
   * it holds exactly them; `arrange()` then lays them out. A comment among them moves with what it
   * holds, so comments nest. One undo step. It shows the graph, as `arrange()` does; not available
   * inside `edit()`.
   */
  comment(
    ownerId: string,
    graph: string,
    text: string,
    members: { readonly nodes?: readonly string[]; readonly comments?: readonly string[] },
  ): string;
}

export interface AgentApiDependencies {
  readonly store: Store;
  readonly transport: TransportStore;
  readonly previewSettings: PreviewSettingsStore;
  readonly previewQuality: PreviewQualityState;
  readonly gizmoSettings: GizmoSettingsStore;
  readonly camera: ViewportCamera;
  readonly coordinator: Pick<
    SceneCoordinator,
    "advance" | "capture" | "measureOverdraw" | "getView" | "setView"
  >;
  /** Frames an entity in the viewport (the preview's `F`). */
  readonly focusEntity: (entity: SceneEntity) => void;
  /** The live viewport object of an entity, for framing a capture on it and counting it alone. */
  readonly entityObject: (entity: SceneEntity) => Object3D | undefined;
  /** Shows the active owner's graph `name` on the canvas. */
  readonly showGraph: ShowGraph;
  /** The asset decodes the preview's readers wait for. */
  readonly decodes: Pick<AssetDecodes, "idle">;
}

declare global {
  interface Window {
    sparcoon?: SparcoonAgentApi;
  }
}

export function createAgentApi(dependencies: AgentApiDependencies): SparcoonAgentApi {
  const {
    store,
    transport,
    coordinator,
    focusEntity,
    entityObject,
    showGraph,
    previewQuality,
    decodes,
  } = dependencies;
  return {
    version: AGENT_API_VERSION,
    ...createEditApi(liveSession(store)),
    catalog: createCatalogApi(),
    assets: createAssetsApi(store),
    project: createProjectApi(dependencies),
    preview: createPreviewApi({
      store,
      transport,
      coordinator,
      focusEntity,
      entityObject,
      previewQuality,
      decodes,
    }),
    edit: (body) => runTransaction(store, (staging) => body(createEditApi(stagedSession(staging)))),
    undo: (): boolean => {
      const available = store.canUndo;
      store.undo();
      return available;
    },
    redo: (): boolean => {
      const available = store.canRedo;
      store.redo();
      return available;
    },
    status: (ownerId) => readStatus(store, decodes, ownerId),
    arrange: (ownerId, graph) => arrangeOwnerGraph(store, showGraph, ownerId, graph),
    comment: (ownerId, graph, text, members) =>
      commentOwnerGraph(store, showGraph, ownerId, graph, text, members),
  };
}

/** Builds the API and publishes it as `window.sparcoon`. */
export function installAgentApi(dependencies: AgentApiDependencies): SparcoonAgentApi {
  const api = createAgentApi(dependencies);
  window.sparcoon = api;
  return api;
}
