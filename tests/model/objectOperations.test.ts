import { describe, expect, it } from "vitest";

import { RENDER_SINK_ID, SPAWN_SINK_ID, UPDATE_SINK_ID } from "../../src/domain/sinkIdentity";
import { createDefaultEmitter } from "../../src/model/defaultDocuments";
import {
  behaviorOperations,
  objectOperationsTotal,
  surfaceOperations,
} from "../../src/model/objectOperations";
import { selectObjectCost, selectSceneCost, selectSinkOperations } from "../../src/model/selectors";
import { Store } from "../../src/model/store";
import { createTestState } from "../helpers/testDocument";

describe("object operations", () => {
  it("sum each sink's stages", () => {
    expect(surfaceOperations({ draw: 1, vertex: 2, fragment: 3 })).toEqual({ [RENDER_SINK_ID]: 6 });
    expect(behaviorOperations({ pass: 1, particle: 2 }, { pass: 3, particle: 4 })).toEqual({
      [SPAWN_SINK_ID]: 3,
      [UPDATE_SINK_ID]: 7,
    });
    expect(behaviorOperations(undefined, { pass: 0, particle: 4 })).toEqual({
      [UPDATE_SINK_ID]: 4,
    });
    expect(
      objectOperationsTotal({ render: { [RENDER_SINK_ID]: 6 }, behavior: { [UPDATE_SINK_ID]: 7 } }),
    ).toBe(13);
    expect(objectOperationsTotal(undefined)).toBe(0);
  });

  it("leave a muted object out of the scene's total", () => {
    const state = createTestState();
    const hidden = { ...createDefaultEmitter("emitter_2", "Hidden"), hidden: true };
    const scene = { ...state.source.scene, emitters: [...state.source.scene.emitters, hidden] };
    const store = new Store({ ...state, source: { ...state.source, scene } });
    store.setDerived({
      operations: new Map([
        ["emitter_1", { render: { [RENDER_SINK_ID]: 10 }, behavior: { [UPDATE_SINK_ID]: 5 } }],
        ["emitter_2", { render: { [RENDER_SINK_ID]: 100 } }],
      ]),
    });
    expect(selectSceneCost(store)).toBe(15);
    expect(selectObjectCost(store, "emitter_2")).toBe(100);
    expect(selectSinkOperations(store, "emitter_1", "behavior")).toEqual({ [UPDATE_SINK_ID]: 5 });
    expect(selectSinkOperations(store, "emitter_1", "trail")).toBeUndefined();
  });
});
