import * as sparcoon from "sparcoon";
import type * as three from "three";
import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_VIEWPORT_VIEW } from "../../src/domain/viewportView";
import { addVfxMesh, setEmitterMinQuality, setVfxMeshMinQuality } from "../../src/model/commands";
import { createInitialState } from "../../src/model/defaultDocuments";
import type { SourceState } from "../../src/model/editorState";
import { selectEmitters } from "../../src/model/selectors";
import { Store } from "../../src/model/store";
import { emitProjectModule } from "../../src/persistence/exportTypeScript";
import { serializeProject } from "../../src/persistence/projectFile";
import { loadedProject } from "../helpers/loadedProject";
import { loadModule } from "../helpers/loadModule";
import { createTestState } from "../helpers/testDocument";

afterEach(() => {
  sparcoon.fxSetQuality("high");
});

/** `source` with its first emitter shown only from `level`. */
function withFirstEmitterFrom(source: SourceState, level: "medium" | "high"): SourceState {
  const [emitter, ...rest] = source.scene.emitters;
  return {
    ...source,
    scene: { ...source.scene, emitters: [{ ...emitter, minQuality: level }, ...rest] },
  };
}

describe("an entity's quality threshold", () => {
  it("is set by its command, omitted at every level, and undone like any edit", () => {
    const store = new Store(createInitialState());
    const id = selectEmitters(store)[0].id;
    setEmitterMinQuality(store, id, "high");
    expect(selectEmitters(store)[0].minQuality).toBe("high");
    setEmitterMinQuality(store, id, "low");
    expect("minQuality" in selectEmitters(store)[0]).toBe(false);
    store.undo();
    expect(selectEmitters(store)[0].minQuality).toBe("high");
  });

  it("is set on a mesh the same way", () => {
    const store = new Store(createInitialState());
    const id = addVfxMesh(store);
    setVfxMeshMinQuality(store, id, "medium");
    expect(store.getSource().scene.meshes.find((mesh) => mesh.id === id)?.minQuality).toBe(
      "medium",
    );
  });

  it("round-trips through the project file, dropping an unknown value", async () => {
    const base = createInitialState().source;
    const saved = withFirstEmitterFrom(base, "medium");
    const restored = await loadedProject(await serializeProject(saved, DEFAULT_VIEWPORT_VIEW));
    expect(restored?.scene.emitters[0]?.minQuality).toBe("medium");

    const unknown = {
      ...base,
      scene: {
        ...base.scene,
        emitters: [{ ...base.scene.emitters[0], minQuality: "ultra" }],
      },
    } as unknown as SourceState;
    const dropped = (await loadedProject(await serializeProject(unknown, DEFAULT_VIEWPORT_VIEW)))
      ?.scene.emitters[0];
    expect(dropped !== undefined && "minQuality" in dropped).toBe(false);
  });

  it("is exported, and an effect created below it does not build the emitter", () => {
    const base = createTestState().source;
    expect(emitProjectModule(base)).not.toContain("minQuality");
    const text = emitProjectModule(withFirstEmitterFrom(base, "high"));
    expect(text).toContain('      minQuality: "high",');

    const module = loadModule(text);
    const Effect = module["Effect"] as new (assets: Record<string, never>) => three.Group & {
      getEmitter(name: string): unknown;
      dispose(): void;
    };
    const name = base.scene.emitters[0].name;
    sparcoon.fxSetQuality("medium");
    const below = new Effect({});
    sparcoon.fxSetQuality("high");
    const at = new Effect({});
    try {
      expect(below.getEmitter(name)).toBeUndefined();
      expect(at.getEmitter(name)).toBeDefined();
    } finally {
      below.dispose();
      at.dispose();
    }
  });
});
