import type { RenderItem } from "three";
import { afterEach, describe, expect, it } from "vitest";

import { SPAWN_SINK_ID, SPAWN_TRY_GPU_SIMULATION_PARAM } from "../../src/domain/nodePalette";
import { addEmitter, addVfxMesh, moveEmitter, updateNodeParam } from "../../src/model/commands";
import { Store } from "../../src/model/store";
import { compareBlendedItems } from "../../src/render/drawOrder";
import type { SceneEmitters } from "../../src/render/sceneEmitters";
import { createPreview, destroyPreviews } from "../helpers/previewScene";
import { createTestState } from "../helpers/testDocument";

afterEach(destroyPreviews);

const item = (values: Partial<RenderItem>): RenderItem =>
  ({ groupOrder: 0, renderOrder: 0, z: 0, id: 0, ...values }) as RenderItem;

describe("the preview's draw order", () => {
  /** The ids of the scene's objects as the VFX group holds them. */
  function drawnIds(emitters: SceneEmitters, ids: readonly string[]): string[] {
    const { children } = emitters.effects;
    const place = (id: string): number => children.indexOf(emitters.objectsOf([id])[0]);
    return [...ids].sort((first, second) => place(first) - place(second));
  }

  it("follows the list after a move and after an emitter is rebuilt, meshes last", () => {
    const store = new Store(createTestState());
    const emitters = createPreview();
    const first = store.getSource().scene.emitters[0].id;
    const mesh = addVfxMesh(store);
    const second = addEmitter(store);
    const third = addEmitter(store);
    emitters.sync(store.getSource().scene);
    expect(drawnIds(emitters, [mesh, third, second, first])).toEqual([first, second, third, mesh]);

    moveEmitter(store, third, 0);
    const moved = emitters.sync(store.getSource().scene);
    expect(moved.recompiled).toBe(false);
    expect(drawnIds(emitters, [first, second, third, mesh])).toEqual([third, first, second, mesh]);

    const [before] = emitters.objectsOf([third]);
    updateNodeParam(store, "behaviorGraph", SPAWN_SINK_ID, SPAWN_TRY_GPU_SIMULATION_PARAM, false);
    emitters.sync(store.getSource().scene);
    expect(emitters.objectsOf([third])[0]).not.toBe(before);
    expect(drawnIds(emitters, [first, second, third, mesh])).toEqual([third, first, second, mesh]);
  });

  it("draws the farther first and keeps the scene's order at the same depth", () => {
    const rebuilt = item({ id: 9 });
    const older = item({ id: 1 });
    const far = item({ id: 5, z: 0.5 });
    const raised = item({ id: 2, z: 0.9, renderOrder: 1 });
    expect([raised, rebuilt, older, far].sort(compareBlendedItems)).toEqual([
      far,
      rebuilt,
      older,
      raised,
    ]);
  });
});
