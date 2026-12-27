import { describe, expect, it, vi } from "vitest";

import type { SpriteSheetSettings } from "../../src/domain/spriteSheet";
import { SheetLight } from "../../src/domain/spriteSheetLight";
import { DEFAULT_VIEWPORT_VIEW } from "../../src/domain/viewportView";
import { setProjectName } from "../../src/model/commands";
import { setTimelineDuration } from "../../src/model/commands/timelineCommands";
import { createInitialState } from "../../src/model/defaultDocuments";
import {
  type BakeSpriteSheet,
  type FitBakeCamera,
  type SpriteSheetBake,
  SpriteSheetBakeError,
} from "../../src/model/spriteSheetBake";
import { SpriteSheetSession } from "../../src/model/spriteSheetSession";
import { Store } from "../../src/model/store";

const FITTED = { position: [0, 1, 9], target: [0, 1, 0], fov: 30 } as const;

/** An open session over a fresh project, baking with `bake`. */
function opened(bake: BakeSpriteSheet, fit: FitBakeCamera = () => Promise.resolve(FITTED)) {
  const store = new Store(createInitialState());
  let view = DEFAULT_VIEWPORT_VIEW;
  const session = new SpriteSheetSession(store, () => view, bake, fit);
  session.open();
  return {
    store,
    session,
    moveViewport: (position: readonly [number, number, number]): void => {
      view = { ...view, position };
    },
  };
}

function baked(settings: SpriteSheetSettings): SpriteSheetBake {
  const image = { width: 1, height: 1, pixels: new Uint8Array(4) };
  return {
    settings,
    color: image,
    normals: settings.normals ? image : undefined,
    motion: undefined,
    light: new SheetLight(),
    warnings: settings.normals ? ["glow", "unfinished"] : ["unfinished"],
    planeSize: undefined,
    offset: undefined,
  };
}

const succeeds: BakeSpriteSheet = (settings) => Promise.resolve(baked(settings));

describe("sprite sheet session", () => {
  it("leaves the project alone until a setting changes, and is undoable then", () => {
    const { store, session } = opened(succeeds);
    expect(store.getSource().spriteSheet).toBeUndefined();
    session.setSettings({ columns: 4 });
    expect(store.getSource().spriteSheet).toMatchObject({ columns: 4, rows: 16, frames: 64 });
    expect(session.get()?.settings.columns).toBe(4);
    store.undo();
    expect(session.get()?.settings.columns).toBe(8);
  });

  it("takes the camera from the viewport when asked, not as it moves", () => {
    const { session, moveViewport } = opened(succeeds);
    session.setSettings({ rows: 4 });
    moveViewport([1, 2, 3]);
    session.setSettings({ rows: 2 });
    expect(session.get()?.settings.camera).toEqual(DEFAULT_VIEWPORT_VIEW);
    session.takeViewportView();
    expect(session.get()?.settings.camera.position).toEqual([1, 2, 3]);
  });

  it("makes one undo step of a gesture, however it ends", () => {
    const { store, session } = opened(succeeds);
    const move = (x: number): void =>
      session.setSettingsLive({ camera: { ...DEFAULT_VIEWPORT_VIEW, position: [x, 2, 7] } });
    move(1);
    move(2);
    expect(session.get()?.settings.camera.position).toEqual([2, 2, 7]);
    expect(store.canUndo).toBe(false);
    session.endGesture();
    session.endGesture();
    move(3);
    session.close();
    expect(store.getSource().spriteSheet?.camera.position).toEqual([3, 2, 7]);
    store.undo();
    expect(store.getSource().spriteSheet?.camera.position).toEqual([2, 2, 7]);
    store.undo();
    expect(store.canUndo).toBe(false);
  });

  it("keeps the camera when the rest returns to the defaults", () => {
    const { session, moveViewport } = opened(succeeds);
    session.setSettings({ rows: 4 });
    moveViewport([1, 2, 3]);
    session.reset();
    expect(session.get()?.settings).toMatchObject({ rows: 8, camera: DEFAULT_VIEWPORT_VIEW });
  });

  it("fits the camera to the effect as one undo step", async () => {
    const { store, session } = opened(succeeds);
    const running = session.fitCamera();
    expect(session.get()?.job).toEqual({ kind: "fit", progress: 0 });
    await running;
    expect(session.get()).toMatchObject({ job: undefined, settings: { camera: FITTED } });
    store.undo();
    expect(session.get()?.settings.camera).toEqual(DEFAULT_VIEWPORT_VIEW);
  });

  it("tells that there is nothing to fit the camera to", async () => {
    const { store, session } = opened(succeeds, () =>
      Promise.reject(new SpriteSheetBakeError("empty")),
    );
    await session.fitCamera();
    expect(session.get()).toMatchObject({ job: undefined, failure: "empty" });
    expect(store.canUndo).toBe(false);
  });

  it("leaves out an unsound change", () => {
    const { store, session } = opened(succeeds);
    session.setSettings({ frames: 300 });
    expect(store.getSource().spriteSheet).toBeUndefined();
  });

  it("saves the settings it bakes, and marks the bake stale once they change", async () => {
    const { store, session } = opened(succeeds);
    await session.run();
    expect(session.get()).toMatchObject({ job: undefined, failure: undefined });
    expect(session.get()?.baked?.settings).toBe(store.getSource().spriteSheet);
    setProjectName(store, "Other");
    expect(session.get()?.baked).toBeDefined();
    session.setSettings({ start: 1 });
    expect(session.get()).toMatchObject({ isStale: true, baked: { settings: { start: 0 } } });
    store.undo();
    expect(session.get()).toMatchObject({ isStale: false, baked: { settings: { start: 0 } } });
  });

  it("changes the images of a bake without another one", async () => {
    const { session } = opened(succeeds);
    session.setSettings({ normals: true });
    await session.run();
    expect(session.get()?.baked?.warnings).toEqual(["glow", "unfinished"]);
    session.setSettings({ color: false, normalsAlpha: true });
    expect(session.get()).toMatchObject({ isStale: false, baked: { color: undefined } });
    expect(session.get()?.baked?.warnings).toEqual(["unfinished"]);
    session.setSettings({ color: true, normals: false });
    expect(session.get()?.isStale).toBe(true);
  });

  it("gives the motion once it is asked for, and has it to compare by before that", async () => {
    const image = { width: 1, height: 1, pixels: new Uint8Array(4) };
    const motion = { image, strength: 1, warnings: ["mismatched"] } as const;
    const { session } = opened((settings) => Promise.resolve({ ...baked(settings), motion }));
    await session.run();
    expect(session.get()?.baked).toMatchObject({ motion: undefined, playedMotion: motion });
    expect(session.get()?.baked?.warnings).toEqual(["unfinished"]);
    session.setSettings({ motion: true });
    expect(session.get()).toMatchObject({ isStale: false, baked: { motion } });
    expect(session.get()?.baked?.warnings).toEqual(["unfinished", "mismatched"]);
  });

  it("marks the bake stale once the effect changes, until that is undone", async () => {
    const { store, session } = opened(succeeds);
    await session.run();
    setProjectName(store, "Other");
    expect(session.get()?.isStale).toBe(false);
    setTimelineDuration(store, 3);
    expect(session.get()?.isStale).toBe(true);
    expect(session.get()?.baked).toBeDefined();
    store.undo();
    expect(session.get()?.isStale).toBe(false);
  });

  it("shows no bake of another camera", async () => {
    const { store, session, moveViewport } = opened(succeeds);
    await session.run();
    session.setSettings({ start: 1 });
    moveViewport([1, 2, 3]);
    session.takeViewportView();
    expect(session.get()).toMatchObject({ baked: undefined, isStale: false });
    store.undo();
    expect(session.get()).toMatchObject({ isStale: true, baked: { settings: { start: 0 } } });
  });

  it("tells why a bake gave no sheet", async () => {
    const empty = opened(() => Promise.reject(new SpriteSheetBakeError("empty")));
    await empty.session.run();
    expect(empty.session.get()?.failure).toBe("empty");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const failed = opened(() => Promise.reject(new Error("lost")));
    await failed.session.run();
    expect(failed.session.get()?.failure).toBe("failed");
  });

  it("keeps the last bake while another runs", async () => {
    const { session } = opened(succeeds);
    await session.run();
    const running = session.run();
    expect(session.get()).toMatchObject({ job: { kind: "bake", progress: 0 }, isStale: false });
    expect(session.get()?.baked).toBeDefined();
    await running;
    expect(session.get()?.baked).toBeDefined();
  });

  it("stops a bake without a failure, and starts the next after it has let go", async () => {
    const steps: string[] = [];
    const { session } = opened(async (settings, progress) => {
      steps.push("start");
      await new Promise((resolve) => setTimeout(resolve, 5));
      steps.push("end");
      progress?.signal?.throwIfAborted();
      return baked(settings);
    });
    const first = session.run();
    await new Promise((resolve) => setTimeout(resolve, 1));
    session.stop();
    expect(session.get()).toMatchObject({ job: undefined, failure: undefined });
    await Promise.all([first, session.run()]);
    expect(steps).toEqual(["start", "end", "start", "end"]);
    expect(session.get()?.baked).toBeDefined();
  });
});
