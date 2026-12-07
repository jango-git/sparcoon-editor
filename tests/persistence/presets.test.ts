import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { libraryAssetNames } from "../../src/model/selectors";
import { compileEmitter, compileMesh } from "../../src/persistence/exportCompile";
import { EMPTY_PRESET, PROJECT_PRESETS, SPARKS_PRESET } from "../../src/persistence/presets";
import { loadedProject } from "../helpers/loadedProject";

/**
 * `loadPresetSource` fetches its bundled JSON at runtime (`import.meta.url`-relative), which
 * Node's `fetch` doesn't serve for `file://` URLs - so this reads the checked-in file directly
 * and runs it through the same parser, to catch a shape regression without touching the network path.
 */
const PRESETS_DIRECTORY = new URL("../../src/persistence/presets/", import.meta.url);

function readBundledPreset(fileName: string): string {
  return readFileSync(new URL(fileName, PRESETS_DIRECTORY), "utf8");
}

/** Milliseconds for a test that loads every bundled preset, which takes seconds on its own and
 *  more beside the rest of the suite. */
const PRESET_SWEEP_TIMEOUT = 30_000;

describe("bundled project presets", () => {
  it("lists Empty first (the start-over option), then Sparks, ahead of the showcase effects", () => {
    // The only ordering contract: the menu opens with Empty and Sparks; the showcase order is free.
    expect(PROJECT_PRESETS[0]).toBe(EMPTY_PRESET);
    expect(PROJECT_PRESETS[1]).toBe(SPARKS_PRESET);
  });

  it("lists every bundled preset JSON exactly once", () => {
    const bundled = readdirSync(PRESETS_DIRECTORY).filter((name) => name.endsWith(".json"));
    expect(PROJECT_PRESETS.map((preset) => preset.fileName).sort()).toEqual(bundled.sort());
  });

  it("every preset has a unique id", () => {
    const ids = PROJECT_PRESETS.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it(
    "every bundled preset's JSON parses to a document with something in it",
    async () => {
      for (const preset of PROJECT_PRESETS) {
        const source = await loadedProject(readBundledPreset(preset.fileName));
        expect(source, preset.fileName).toBeDefined();
        expect(source!.scene.emitters.length, preset.fileName).toBeGreaterThan(0);
      }
    },
    PRESET_SWEEP_TIMEOUT,
  );

  it(
    "every bundled preset's emitters and meshes actually compile, not just parse",
    async () => {
      for (const preset of PROJECT_PRESETS) {
        const source = await loadedProject(readBundledPreset(preset.fileName));
        expect(source, preset.fileName).toBeDefined();
        // As the export compiles them: against the preset's content library.
        const library = libraryAssetNames(source!);
        for (const emitter of source!.scene.emitters) {
          expect(
            () => compileEmitter(emitter, undefined, library),
            `${preset.fileName}: ${emitter.name}`,
          ).not.toThrow();
        }
        for (const mesh of source!.scene.meshes) {
          expect(() => compileMesh(mesh), `${preset.fileName}: ${mesh.name}`).not.toThrow();
        }
      }
    },
    PRESET_SWEEP_TIMEOUT,
  );
});
