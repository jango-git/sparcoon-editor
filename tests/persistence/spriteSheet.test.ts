import { describe, expect, it } from "vitest";

import { defaultSpriteSheetSettings } from "../../src/domain/spriteSheet";
import { DEFAULT_VIEWPORT_VIEW } from "../../src/domain/viewportView";
import { createInitialState } from "../../src/model/defaultDocuments";
import { deserializeProject, serializeProject } from "../../src/persistence/projectFile";

async function reloaded(spriteSheet: unknown) {
  const source = { ...createInitialState().source, spriteSheet } as never;
  const read = await deserializeProject(await serializeProject(source, DEFAULT_VIEWPORT_VIEW));
  if (read.kind !== "loaded") {
    throw new Error(read.kind);
  }
  return read.source;
}

describe("sprite sheet settings in the project file", () => {
  const settings = {
    ...defaultSpriteSheetSettings(DEFAULT_VIEWPORT_VIEW, 3),
    leftOut: ["emitter_1"],
    cutByScene: true,
    colorAlpha: false,
    normals: true,
    normalsAlpha: true,
  };

  it("come back as saved", async () => {
    expect((await reloaded(settings)).spriteSheet).toEqual(settings);
  });

  it("are dropped when absent or damaged", async () => {
    expect(await reloaded(undefined)).not.toHaveProperty("spriteSheet");
    expect(await reloaded({ ...settings, size: 77 })).not.toHaveProperty("spriteSheet");
    expect(await reloaded({ ...settings, camera: {} })).not.toHaveProperty("spriteSheet");
    expect(await reloaded({ ...settings, frames: "64" })).not.toHaveProperty("spriteSheet");
  });
});
