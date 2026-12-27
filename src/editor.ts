/** Editor composition root: wires the layers UI -> command -> model -> event -> render; the store and its events are the single source of truth. */

import { Vector2 } from "three";

import { installAgentApi } from "./agent";
import { DEFAULT_VIEWPORT_VIEW } from "./domain/viewportView";
import { initGraphText } from "./i18n";
import { STUDIO_SCENE_NAME } from "./model/assets";
import { insertTransformKeyframes } from "./model/commands";
import { type SceneEntity, VFX_ENTITY } from "./model/entity";
import { snapTimeToFrame } from "./model/frames";
import { Pipeline } from "./model/pipeline";
import { SelectionStore } from "./model/selectionStore";
import { hasInfinitePlay, selectActiveGraphOwner } from "./model/selectors";
import { Store } from "./model/store";
import { TRANSFORM_CHANNELS } from "./model/transform";
import { TransportStore } from "./model/transport";
import { createAutosave } from "./persistence/autosave";
import { loadInitialState } from "./persistence/loadState";
import { saveSource } from "./persistence/localStore";
import { DEFAULT_PROJECT_PRESET, loadPresetSource } from "./persistence/presets";
import { AssetDecodes } from "./render/assetDecodes";
import { createBakeCameraFitter } from "./render/bakeCameraFitter";
import { BakeCameraMarker } from "./render/bakeCameraMarker";
import { openBakeStage } from "./render/bakeStage";
import { type DecodedEnvironment, EnvironmentTextureRegistry } from "./render/environmentTexture";
import { MeshAssetScene } from "./render/meshAssetScene";
import { PreviewTakeover } from "./render/previewTakeover";
import { SceneAssetRegistry } from "./render/sceneAssetRegistry";
import { SceneCoordinator } from "./render/sceneCoordinator";
import { SceneEmitters } from "./render/sceneEmitters";
import type { PreviewWork } from "./render/settle";
import { createSpriteSheetBaker } from "./render/spriteSheetBaker";
import { TextureRegistry } from "./render/textureRegistry";
import { TimelineDispatcher } from "./render/timelineDispatcher";
import { TransformGuides } from "./render/transformGuides";
import { VolumeTextureRegistry } from "./render/volumeTextureRegistry";
import { GizmoSettingsStore } from "./settings/gizmoSettings";
import { PreviewSettingsStore } from "./settings/previewSettings";
import { detectRenderBackend } from "./settings/renderBackend";
import { mountApplicationShell } from "./ui/appShell";
import type { EditorContext } from "./ui/editorContext";
import { HotkeyRouter } from "./ui/focus/hotkeyRouter";
import { EditorPanel } from "./ui/focus/panelFocus";
import { PanelFocus } from "./ui/focus/panelFocus";
import { PanelFocusTracker } from "./ui/focus/panelFocusTracker";
import { installHotkeys } from "./ui/hotkeys";
import { InputMode, InputModeState } from "./ui/inputMode";
import { PreviewQualityState } from "./ui/previewQuality";
import { PreviewViewModeState } from "./ui/previewViewMode";
import { commitEntitySelection } from "./ui/selection";
import { installPreviewContextMenu } from "./ui/tools/previewContextMenu";
import { TransformTool } from "./ui/tools/transformTool";
import { ViewportCamera } from "./ui/viewportCamera";

/** Builds the editor into `root`. The entry point (main.ts) has already applied the theme and
 *  loaded the interface dictionary. */
export async function startEditor(root: HTMLElement): Promise<void> {
  // Node and compiler-error text is only needed once a graph paints, so it loads here rather
  // than in the entry point.
  await initGraphText();

  // Right-click is a tool gesture (pan/orbit/menu) across the editor, so the native context menu
  // is suppressed app-wide; listening on `document` also covers menus mounted outside the app root.
  document.addEventListener("contextmenu", (event) => event.preventDefault());

  // Tab focus traversal is noise in a pointer-driven editor, so it's suppressed everywhere except
  // inside a text field; capture phase so this wins before any widget's own handler.
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Tab") {
        return;
      }
      const target = event.target;
      const editable =
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement);
      if (!editable) {
        event.preventDefault();
      }
    },
    true,
  );

  const initial = await loadInitialState(() => loadPresetSource(DEFAULT_PROJECT_PRESET));
  const store = new Store(initial.state);
  const camera = new ViewportCamera(
    (initial.preset === undefined ? ViewportCamera.stored() : initial.preset.camera) ??
      DEFAULT_VIEWPORT_VIEW,
  );

  const previewSettings = new PreviewSettingsStore();
  // Sets the runtime's quality level before any preview emitter is built.
  const previewQuality = new PreviewQualityState();
  // Transient transport state. Loops over the length in `source.timeline`, read live.
  const transport = new TransportStore(
    () => store.getSource().timeline.duration,
    () => hasInfinitePlay(store),
    () => store.getSource().timeline.loop,
  );
  // The time a re-pose (rebuild, view edit) samples at, the same as the transport drive's: the
  // caret itself while playing (poses run continuously), else snapped to the frame it sits on.
  const poseTime = (): number =>
    transport.isPlaying()
      ? transport.getTime()
      : snapTimeToFrame(transport.getTime(), store.getSource().timeline.fps);

  // Which workspace panel the pointer is over drives both the accent ring and the keymap the
  // hotkey router applies. The tracker sets it from the cursor; the router reads it live.
  const panelFocus = new PanelFocus();
  const panelFocusTracker = new PanelFocusTracker(panelFocus);
  const router = new HotkeyRouter(panelFocus);
  // Which entity the preview gizmo / hotkeys target; transient editor focus like the transport,
  // seeded from the document's active graph owner so a reload's highlight matches the restored graph.
  const timelineSelection = new SelectionStore();
  {
    const owner = selectActiveGraphOwner(store);
    if (owner.kind === "vfxMesh") {
      timelineSelection.selectVfxMesh(owner.id);
    } else {
      timelineSelection.selectEmitter(owner.id);
    }
  }
  const gizmoSettings = new GizmoSettingsStore();
  const inputMode = new InputModeState();
  const viewMode = new PreviewViewModeState();
  const context: EditorContext = {
    store,
    transport,
    router,
    panelFocus,
    panelFocusTracker,
    selection: timelineSelection,
    inputMode,
    previewSettings,
    previewQuality,
    gizmoSettings,
    viewMode,
    camera,
    bakeSpriteSheet: (settings, progress) => bakeSpriteSheet(settings, progress),
    fitBakeCamera: (settings, progress) => fitBakeCamera(settings, progress),
    openBakeStage: (shot, options) =>
      openBakeStage(coordinator, shot, {
        ...options,
        hidden: (leftOut) => sceneEmitters.objectsOf(leftOut),
      }),
  };
  const shell = mountApplicationShell(root, context);

  // Fixed for the session (settings/renderBackend.ts): the preview's own switch persists a
  // change and reloads, rather than swapping the renderer/compiler live.
  const renderBackend = detectRenderBackend();
  const coordinator = new SceneCoordinator(
    shell.canvas,
    shell.previewContainer,
    previewSettings,
    renderBackend,
    () => transport.isPlaying(),
    shell.reportStats,
  );
  coordinator.navigation.onViewChange((view) => camera.report(view));
  camera.onRequest((view) => coordinator.navigation.setView(view));
  coordinator.navigation.setView(camera.view);
  const applyInputMode = (): void =>
    coordinator.navigation.setTouchpad(inputMode.mode === InputMode.Touchpad);
  inputMode.onChange(applyInputMode);
  applyInputMode();
  coordinator.setOverdrawReadout(shell.reportOverdraw);
  viewMode.onChange((mode) => coordinator.setViewMode(mode));
  const decodes = new AssetDecodes();
  // The texture registry turns the asset library's data-URL images into live GPU textures
  // the preview binds into its Texture slots. A finished async decode rebinds.
  const textures = new TextureRegistry(() => pipeline.scheduleRecompute(), decodes);
  // HDRI decode drives the viewport background and light probe. `derivedSunFor` re-derives the Sun
  // once per activation, so a manual Sun edit under an HDRI is not overwritten.
  let derivedSunFor: DecodedEnvironment | undefined;
  function applyActiveEnvironment(): void {
    const decoded = environments.resolve(store.getSource().activeEnvironmentName);
    if (decoded === undefined) {
      derivedSunFor = undefined;
    } else if (decoded !== derivedSunFor) {
      derivedSunFor = decoded;
      previewSettings.update({
        sun: decoded.sun.enabled,
        sunColor: decoded.sun.color,
        sunIntensity: decoded.sun.intensity,
        sunAzimuth: decoded.sun.azimuth,
        sunElevation: decoded.sun.elevation,
      });
    }
    coordinator.setActiveEnvironment(decoded);
  }
  const environments = new EnvironmentTextureRegistry(applyActiveEnvironment, decodes);
  /** Shows the active scene. An uploaded scene still decoding leaves the one shown before it. */
  function applyActiveScene(): void {
    const name = store.getSource().activeSceneName;
    if (name === STUDIO_SCENE_NAME) {
      coordinator.setPreviewScene({ kind: "studio" });
      return;
    }
    const root = scenes.resolve(name);
    if (root !== undefined) {
      coordinator.setPreviewScene({ kind: "asset", root });
    }
  }
  const scenes = new SceneAssetRegistry(applyActiveScene, decodes);
  // Synchronous, unlike TextureRegistry: no load callback.
  const meshAssets = new MeshAssetScene(coordinator.scene);
  coordinator.setAfterAdvance(() => meshAssets.pose(poseTime()));
  const volumes = new VolumeTextureRegistry(() => pipeline.scheduleRecompute(), decodes);
  const sceneEmitters = new SceneEmitters(
    coordinator.scene,
    (name) => textures.resolve(name),
    coordinator.getCamera(),
    coordinator.getRenderer(),
    renderBackend,
    poseTime,
    () => ({
      geometries: meshAssets.geometries(),
      meshes: meshAssets.meshes(),
      volumes: volumes.resolveAll(),
    }),
    () => store.getSource().webgl2Only === true,
  );
  // The FPS readout reports the live particle count alongside it; wire the source now that the
  // scene emitters exist (before the first frame).
  coordinator.setParticleCountSource(() => sceneEmitters.totalParticleCount());
  coordinator.setParticleOverflowSource(() => sceneEmitters.totalParticleOverflowCount());
  coordinator.setSceneDepthSource(sceneEmitters);
  // Restart the timeline only on a genuine rebuild (never a value-only rebind, e.g. a timeline-
  // value edit), and keep playing from the top so a live structural edit needs no replay tap.
  const pipeline = new Pipeline(store, sceneEmitters, () => {
    if (transport.restartOnRebuild) {
      transport.restart();
    }
  });
  // A program the GPU driver could not link is known only once a frame compiled it, and a rebuild
  // waiting for its GPU kernel runs once the kernel has built: both follow at once.
  coordinator.setAfterRender(() => {
    if (sceneEmitters.checkPrograms()) {
      pipeline.recomputeNow();
    }
  });
  new TimelineDispatcher(
    store,
    transport,
    sceneEmitters,
    () => store.getSource().timeline.duration,
  );

  // Model -> render: sync texture/mesh/volume caches before the coalesced recompute reads them;
  // autosave follows every commit, saving only source, flushed before the tab goes away.
  const autosave = createAutosave(() => saveSource(store.getSource()));
  window.addEventListener("pagehide", () => autosave.flush());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      autosave.flush();
    }
  });
  store.events.sourceStructureChanged.on(() => textures.sync(store.getSource().assets));
  store.events.sourceStructureChanged.on(() => meshAssets.sync(store.getSource().meshAssets));
  store.events.sourceViewChanged.on(() => meshAssets.sync(store.getSource().meshAssets));
  store.events.sourceStructureChanged.on(() => volumes.sync(store.getSource().volumeAssets));
  store.events.sourceStructureChanged.on(() => pipeline.scheduleRecompute());
  previewQuality.onChange(() => pipeline.scheduleRecompute());
  store.events.sourceStructureChanged.on(() => autosave.schedule());
  store.events.sourceViewChanged.on(() => autosave.schedule());
  // Environment-library edits commit as "view" (they feed no compiled graph); a whole-document
  // replace (preset/import) commits "structural" instead and can swap the library entirely, so
  // both need to resync the decode cache and re-resolve the active pointer against it.
  store.events.sourceViewChanged.on(() => environments.sync(store.getSource().environments));
  store.events.sourceStructureChanged.on(() => environments.sync(store.getSource().environments));
  store.events.sourceViewChanged.on(applyActiveEnvironment);
  store.events.sourceStructureChanged.on(applyActiveEnvironment);
  store.events.sourceViewChanged.on(() => scenes.sync(store.getSource().scenes));
  store.events.sourceStructureChanged.on(() => scenes.sync(store.getSource().scenes));
  store.events.sourceViewChanged.on(applyActiveScene);
  store.events.sourceStructureChanged.on(applyActiveScene);
  // A view-only transform edit (gizmo commit / inspector field / transform keyframe) never
  // recompiles, so it doesn't run the pipeline - re-pose the scene directly at the caret.
  // A reaction's numbers are a view edit (no rebuild); its links carry them, so they follow it.
  store.events.sourceViewChanged.on(() => sceneEmitters.wireReactions(store.getSource().scene));
  store.events.sourceViewChanged.on(() =>
    sceneEmitters.applySceneTransforms(store.getSource().scene, poseTime()),
  );
  // Highlight the selected entity's preview gizmo, and keep it lit across rebuilds.
  sceneEmitters.setSelected(timelineSelection.get());
  timelineSelection.subscribe(() => sceneEmitters.setSelected(timelineSelection.get()));
  // Follow the document's active graph owner with the transient selection (add/remove/switch can
  // move it out from under the selection); the VFX group has no id, so its own pick stays sticky.
  store.events.sourceStructureChanged.on(() => {
    const selected = timelineSelection.get();
    if (selected.kind === "vfx") {
      return;
    }
    // The one existence-checked resolver both this and the graph canvas read, so the gizmo/timeline
    // highlight can't diverge from the graph-edited object (a just-removed mesh falls back too).
    const owner = selectActiveGraphOwner(store);
    if (owner.kind === "vfxMesh") {
      if (!(selected.kind === "vfxMesh" && selected.id === owner.id)) {
        timelineSelection.selectVfxMesh(owner.id);
      }
    } else if (selected.kind === "vfxMesh" || selected.id !== owner.id) {
      timelineSelection.selectEmitter(owner.id);
    }
  });

  const bakeCameraMarker = new BakeCameraMarker(coordinator.scene);
  const markBakeCamera = (): void => bakeCameraMarker.show(store.getSource().spriteSheet?.camera);
  store.events.sourceViewChanged.on(markBakeCamera);
  store.events.sourceStructureChanged.on(markBakeCamera);
  camera.onChange((view) => bakeCameraMarker.setEye(view.position));
  bakeCameraMarker.setEye(camera.view.position);
  markBakeCamera();

  installHotkeys(router, context, transport);
  // Ctrl+Space opens the Content screen from any panel, alongside the middlebar's own button -
  // plain Space stays the Viewport/Timeline transport play/pause (transportKeymap in hotkeys.ts),
  // since the router's modifier match keeps the two chords distinct.
  router.registerGlobal([{ code: "Space", modifier: true, run: (): void => shell.openAssets() }]);

  const transformGuides = new TransformGuides(coordinator.scene);
  const transformTool = new TransformTool(
    coordinator.getCamera(),
    shell.canvas,
    transformGuides,
    (enabled) => coordinator.navigation.setEnabled(enabled),
    sceneEmitters,
    context,
  );
  const focusEntity = (entity: SceneEntity): void => {
    const object = sceneEmitters.entityObject(entity) ?? sceneEmitters.entityObject(VFX_ENTITY);
    if (object !== undefined) {
      coordinator.navigation.focusOn(object, entity.kind === "vfx" ? 6 : 2);
    }
  };
  router.registerPanel(EditorPanel.Viewport, [
    { code: "KeyN", run: (): void => shell.toggleTransformPanel() },
    { code: "KeyG", shift: false, run: (): void => transformTool.begin("grab") },
    { code: "KeyR", shift: false, run: (): void => transformTool.begin("rotate") },
    { code: "KeyS", shift: false, run: (): void => transformTool.begin("scale") },
    { code: "KeyF", shift: false, run: (): void => focusEntity(timelineSelection.get()) },
    {
      code: "KeyI",
      run: (): void =>
        insertTransformKeyframes(
          store,
          timelineSelection.get(),
          transport.getTime(),
          TRANSFORM_CHANNELS,
        ),
    },
  ]);
  // Left-click (no drag) picks via raycast; a moved pointer (orbit) or the modal transform
  // tool owning the pointer both suppress it. Bound on the container so overlay dead-zones still resolve.
  {
    const PICK_THRESHOLD = 4;
    let downX = 0;
    let downY = 0;
    // A press begun on a bubbling overlay (the tab strip) orbits but must not also select through it.
    let downOnOverlay = false;
    shell.previewContainer.addEventListener("pointerdown", (event) => {
      downX = event.clientX;
      downY = event.clientY;
      downOnOverlay =
        event.target instanceof Element && Boolean(event.target.closest(".viewport-tabs"));
    });
    shell.previewContainer.addEventListener("pointerup", (event) => {
      if (
        event.button !== 0 ||
        downOnOverlay ||
        transformTool.isActive() ||
        Math.abs(event.clientX - downX) > PICK_THRESHOLD ||
        Math.abs(event.clientY - downY) > PICK_THRESHOLD
      ) {
        return;
      }
      const rectangle = shell.canvas.getBoundingClientRect();
      const ndc = new Vector2(
        ((event.clientX - rectangle.left) / rectangle.width) * 2 - 1,
        -((event.clientY - rectangle.top) / rectangle.height) * 2 + 1,
      );
      const entity = sceneEmitters.pick(ndc, coordinator.getCamera());
      if (entity !== undefined) {
        commitEntitySelection(store, timelineSelection, entity);
      }
    });
  }

  installPreviewContextMenu(shell.previewContainer, store, timelineSelection, transport, () =>
    transformTool.isActive(),
  );

  coordinator.start();

  const previewWork: PreviewWork = {
    decodes,
    awaitsKernels: () => sceneEmitters.awaitsKernels,
  };
  const takeover = new PreviewTakeover({
    store,
    transport,
    coordinator,
    quality: previewQuality,
    work: previewWork,
    objects: sceneEmitters,
  });
  const bakeSpriteSheet = createSpriteSheetBaker(store, takeover);
  const fitBakeCamera = createBakeCameraFitter(takeover);

  installAgentApi({
    store,
    transport,
    previewSettings,
    previewQuality,
    gizmoSettings,
    camera,
    coordinator,
    navigation: coordinator.navigation,
    focusEntity,
    entityObject: (entity) => sceneEmitters.entityObject(entity),
    showGraph: shell.showGraph,
    bakeSpriteSheet,
    fitBakeCamera,
    work: previewWork,
  });

  textures.sync(store.getSource().assets);
  meshAssets.sync(store.getSource().meshAssets);
  volumes.sync(store.getSource().volumeAssets);
  environments.sync(store.getSource().environments);
  scenes.sync(store.getSource().scenes);
  applyActiveScene();
  pipeline.recomputeNow();
}
