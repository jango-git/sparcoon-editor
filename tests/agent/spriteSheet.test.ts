import { describe, expect, it } from "vitest";

import { createSpriteSheetApi } from "../../src/agent/spriteSheet";
import { SheetLight } from "../../src/domain/spriteSheetLight";
import { DEFAULT_VIEWPORT_VIEW } from "../../src/domain/viewportView";
import { createDefaultEmitter, createInitialState } from "../../src/model/defaultDocuments";
import {
  type BakeSpriteSheet,
  type FitBakeCamera,
  SpriteSheetBakeError,
} from "../../src/model/spriteSheetBake";
import { Store } from "../../src/model/store";

const FITTED = { position: [0, 1, 9], target: [0, 1, 0], fov: 30 } as const;

function api(bake: BakeSpriteSheet, fit: FitBakeCamera = () => Promise.resolve(FITTED)) {
  const state = createInitialState();
  state.source = {
    ...state.source,
    scene: { ...state.source.scene, emitters: [createDefaultEmitter("emitter_1", "Emitter")] },
  };
  const store = new Store(state);
  return {
    store,
    spriteSheet: createSpriteSheetApi(store, () => DEFAULT_VIEWPORT_VIEW, bake, fit),
  };
}

/** A sheet of `size` with every byte at `value`. */
function square(size: number, value = 0) {
  return { width: size, height: size, pixels: new Uint8Array(size * size * 4).fill(value) };
}

/** The light of one pixel of `color`, in `0..255`, that hides `coverage` of what is behind it. */
function lightOf([red, green, blue]: readonly [number, number, number], coverage: number) {
  const light = new SheetLight();
  light.add(red, green, blue, Math.max(red, green, blue, coverage), coverage);
  return light;
}

const nothing: BakeSpriteSheet = () => Promise.reject(new SpriteSheetBakeError("empty"));

describe("agent sprite sheet", () => {
  it("changes the project's settings in one undo step", () => {
    const { store, spriteSheet } = api(nothing);
    expect(spriteSheet.get().camera).toEqual(DEFAULT_VIEWPORT_VIEW);
    expect(spriteSheet.set({ size: 512, leftOut: ["emitter_1"] })).toMatchObject({ size: 512 });
    expect(store.getSource().spriteSheet?.leftOut).toEqual(["emitter_1"]);
    store.undo();
    expect(store.getSource().spriteSheet).toBeUndefined();
  });

  it("fits the camera in one undo step, or says why it cannot", async () => {
    const { store, spriteSheet } = api(nothing);
    await expect(spriteSheet.fitCamera()).resolves.toMatchObject({ camera: FITTED });
    store.undo();
    expect(store.getSource().spriteSheet).toBeUndefined();
    const failing = api(nothing, () => Promise.reject(new SpriteSheetBakeError("empty")));
    await expect(failing.spriteSheet.fitCamera()).rejects.toThrow(/rejected/);
  });

  it("refuses unknown keys, unsound values and unknown objects", () => {
    const { spriteSheet } = api(nothing);
    expect(() => spriteSheet.set({ width: 1 } as never)).toThrow(/invalid_argument/);
    expect(() => spriteSheet.set({ size: 100 as never })).toThrow(/size/);
    expect(() => spriteSheet.set({ camera: { position: [0, 0, 0] } as never })).toThrow(/camera/);
    expect(() => spriteSheet.set({ color: false })).toThrow(/color or normals/);
    expect(() => spriteSheet.set({ leftOut: ["emitter_9"] })).toThrow(/not_found/);
  });

  it("returns the sheet as a PNG with what a material needs", async () => {
    const { spriteSheet } = api((settings) =>
      Promise.resolve({
        settings,
        color: square(settings.size),
        normals: undefined,
        motion: undefined,
        light: lightOf([200, 200, 200], 120),
        planeSize: [2, 3],
        offset: undefined,
        warnings: ["unfinished"],
      }),
    );
    spriteSheet.set({ size: 512 });
    const baked = await spriteSheet.bake();
    expect(baked.png).toMatch(/^data:image\/png;base64,/);
    expect(baked).toMatchObject({ additivity: 0.4, planeSize: [2, 3] });
    expect(baked.warnings).toEqual(["unfinished"]);
    expect(baked).not.toHaveProperty("offset");
    expect(baked).not.toHaveProperty("normalsPng");
    expect(baked).not.toHaveProperty("averageColor");
  });

  it("returns the normals, and the average color in place of the image that is off", async () => {
    const { spriteSheet } = api((settings) =>
      Promise.resolve({
        settings,
        color: square(settings.size),
        normals: square(settings.size, 255),
        motion: undefined,
        light: lightOf([200, 100, 0], 200),
        planeSize: undefined,
        offset: undefined,
        warnings: ["glow"],
      }),
    );
    spriteSheet.set({ size: 512, color: false, normals: true });
    const baked = await spriteSheet.bake();
    expect(baked.normalsPng).toMatch(/^data:image\/png;base64,/);
    expect(baked).not.toHaveProperty("png");
    expect(baked.averageColor).toBe("#ff8000");
    expect(baked.warnings).toEqual(["opaque"]);
  });

  it("returns the motion with its strength and warnings only when it is asked for", async () => {
    const { spriteSheet } = api((settings) =>
      Promise.resolve({
        settings,
        color: square(settings.size),
        normals: undefined,
        motion: { image: square(64), strength: 1.5, warnings: ["mismatched"] },
        light: lightOf([200, 200, 200], 200),
        planeSize: undefined,
        offset: undefined,
        warnings: [],
      }),
    );
    spriteSheet.set({ size: 512 });
    const without = await spriteSheet.bake();
    expect(without).not.toHaveProperty("motionPng");
    expect(without.warnings).toEqual([]);
    spriteSheet.set({ motion: true });
    const baked = await spriteSheet.bake();
    expect(baked.motionPng).toMatch(/^data:image\/png;base64,/);
    expect(baked).toMatchObject({ motionStrength: 1.5, warnings: ["mismatched"] });
  });

  it("rejects an empty bake, the default settings saved as on the screen", async () => {
    const { store, spriteSheet } = api(nothing);
    await expect(spriteSheet.bake()).rejects.toThrow(/rejected.*Nothing is drawn/);
    expect(store.getSource().spriteSheet).toBeDefined();
  });
});
