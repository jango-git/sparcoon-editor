/**
 * The Import/Export block of the Content sheet: full-height, borderless, grouped top-down - name,
 * JSON import/export, the TypeScript and asset zip exports, the TypeScript export's switches, the
 * sprite sheet bake, the Unity and Cocos Creator import with the effects it found, then the bundled
 * Examples list last.
 */

import { errorText } from "../engine/core/errorText";
import { t, type TKey } from "../i18n";
import {
  type ImportedProject,
  importedSource,
  importParticleFiles,
  isImportFile,
} from "../import/particleImport";
import { setProjectName, setSharedPrograms, setWebGL2Only } from "../model/commands";
import type { SourceState } from "../model/editorState";
import type { Store } from "../model/store";
import { compileProject, projectUniformUsage } from "../persistence/exportCompile";
import { emitProjectModule } from "../persistence/exportTypeScript";
import {
  EFFECT_PRESETS,
  EMPTY_PRESET,
  loadPresetSource,
  PROJECT_PRESETS,
  type ProjectPreset,
  SPARKS_PRESET,
} from "../persistence/presets";
import { deserializeProject, serializeProject } from "../persistence/projectFile";
import { replaceDocument } from "../persistence/replaceDocument";
import { libraryZip } from "./assetFiles";
import { assetRowElement } from "./assetRows";
import { createSwitchControl } from "./components/switchControl";
import { createElement } from "./dom";
import { downloadFile, projectFileName } from "./download";
import type { EditorContext } from "./editorContext";
import { assetIcons, timelineIcons } from "./icons";
import { outlineButton } from "./outlineButton";

/** Presses to confirm applying a preset (destructive - replaces the whole project - so guarded
 *  harder than a per-asset delete). */
const PRESET_APPLY_CLICKS = 5;

/** Each preset's row preview - a kind glyph, the same role a thumbnail plays for an asset row. */
const PRESET_GLYPHS: Readonly<Record<string, string>> = {
  [EMPTY_PRESET.id]: assetIcons.blank,
  [SPARKS_PRESET.id]: timelineIcons.burst,
  ...Object.fromEntries(EFFECT_PRESETS.map((preset) => [preset.id, timelineIcons.burst])),
};

/**
 * Builds the Import/Export block. `sync` refreshes the name field from the document, skipping the
 * update while the field is focused so it can't stomp mid-edit text. `onBakeSpriteSheet` opens the
 * sprite sheet screen.
 */
export function exportBlock(
  context: EditorContext,
  onBakeSpriteSheet: () => void,
): { element: HTMLElement; sync: () => void } {
  const { store } = context;
  const title = createElement("div", {
    className: "content-sheet__title content-export__title",
    textContent: t("content.columnProject"),
  });

  const nameInput = createElement("input", {
    className: "param__input content-export__input",
    type: "text",
    attributes: { placeholder: t("content.projectNamePlaceholder") },
  });
  nameInput.value = store.getSource().name;
  // Commit on change (blur/Enter), not per keystroke - one history step per rename, not one per key.
  nameInput.addEventListener("change", () => setProjectName(store, nameInput.value));
  const nameField = createElement("label", { className: "content-export__field" }, [
    createElement("span", {
      className: "content-export__label",
      textContent: t("content.projectName"),
    }),
    nameInput,
  ]);

  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = "application/json,.json";
  fileInput.className = "content-sheet__file";
  fileInput.addEventListener("change", () => {
    void importFromFile(fileInput.files?.[0], context);
    fileInput.value = "";
  });

  const saveButton = exportButton(assetIcons.download, "content.saveJson", "content.saveJsonTip");
  saveButton.addEventListener("click", () => void saveProjectJson(context));
  const loadButton = exportButton(assetIcons.upload, "content.loadJson", "content.loadJsonTip");
  loadButton.addEventListener("click", () => fileInput.click());

  const jsonRow = createElement("div", { className: "content-export__row" }, [
    saveButton,
    loadButton,
    fileInput,
  ]);

  // Bundled starter projects - a small project-style row list, one per PROJECT_PRESETS entry
  // (the empty document first). Each apply is guarded the same way a per-asset delete is.
  const presetsTitle = createElement("div", {
    className: "content-group__title",
    textContent: t("content.presetsTitle"),
  });
  const presetsList = createElement(
    "div",
    { className: "content-export__examples" },
    PROJECT_PRESETS.map((preset) => presetRow(context, preset)),
  );

  const typeScriptButton = exportButton(
    assetIcons.upload,
    "content.exportTypeScript",
    "content.exportTypeScriptTip",
  );
  typeScriptButton.addEventListener("click", () => exportTypeScript(store));
  const zipButton = exportButton(assetIcons.upload, "content.exportZip", "content.exportZipTip");
  zipButton.addEventListener("click", () => void exportZip(store));

  const spriteSheetButton = exportButton(
    assetIcons.spriteSheet,
    "content.bakeSpriteSheet",
    "content.bakeSpriteSheetTip",
  );
  spriteSheetButton.addEventListener("click", onBakeSpriteSheet);

  const webgl2Only = exportSwitch(store, "webgl2Only", "content.webgl2OnlyTip", setWebGL2Only);
  const shared = sharedProgramsField(store);
  const imported = importedList(context);
  const form = createElement("div", { className: "content-export__form" }, [
    nameField,
    jsonRow,
    createElement("div", { className: "content-export__row" }, [typeScriptButton, zipButton]),
    webgl2Only.element,
    shared.element,
    spriteSheetButton,
    imported.title,
    imported.row,
    imported.list,
    presetsTitle,
    presetsList,
  ]);

  const sync = (): void => {
    if (document.activeElement !== nameInput) {
      nameInput.value = store.getSource().name;
    }
    webgl2Only.sync();
    shared.sync();
  };

  return { element: createElement("div", { className: "content-export" }, [title, form]), sync };
}

/** The switch of one setting of the TypeScript export, `field` of the project. */
function exportSwitch(
  store: Store,
  field: "sharedPrograms" | "webgl2Only",
  tipKey: TKey,
  set: (store: Store, on: boolean) => void,
): { element: HTMLElement; sync: () => void } {
  const isOn = (): boolean => store.getSource()[field] === true;
  const title = t(`content.${field}`);
  const control = createSwitchControl({
    title,
    description: t(tipKey),
    value: isOn(),
    onChange: (on) => set(store, on),
  });
  const element = createElement("div", { className: "content-export__switch" }, [
    createElement("span", { className: "content-export__label", textContent: title }),
    control.element,
  ]);
  return { element, sync: () => control.set(isOn()) };
}

/**
 * The shared programs switch and, while it is on, how much of the GPU's uniform limit the fullest
 * program of the export takes. The project is compiled for that only when the document changed.
 */
function sharedProgramsField(store: Store): { element: HTMLElement; sync: () => void } {
  const usage = createElement("span", { className: "content-export__label" });
  const control = exportSwitch(
    store,
    "sharedPrograms",
    "content.sharedProgramsTip",
    (target, on) => {
      setSharedPrograms(target, on);
      sync();
    },
  );
  let shown: SourceState | undefined;
  const sync = (): void => {
    const source = store.getSource();
    if (source === shown) {
      return;
    }
    shown = source;
    control.sync();
    const text = source.sharedPrograms === true ? uniformUsageText(source) : "";
    usage.textContent = text;
    usage.hidden = text === "";
  };
  const element = createElement("div", { className: "content-export__field" }, [
    control.element,
    usage,
  ]);
  return { element, sync };
}

/** The fullest program's usage, or why the project does not export. */
function uniformUsageText(source: SourceState): string {
  try {
    const usage = projectUniformUsage(compileProject(source));
    return usage === undefined ? "" : t("content.sharedProgramsUsage", { ...usage });
  } catch (error) {
    return errorText(error);
  }
}

/** A button of the block. */
function exportButton(glyph: string, labelKey: TKey, tipKey: TKey): HTMLButtonElement {
  return outlineButton(glyph, t(labelKey), t(tipKey), "content-export__button");
}

/** Serializes the current document with the viewport camera to a JSON file and triggers a download
 *  named after the project. Exported so the Ctrl+S hotkey (installHotkeys in hotkeys.ts) can share
 *  this exact save path with the Import/Export panel's own Save button. */
export async function saveProjectJson(
  context: Pick<EditorContext, "store" | "camera">,
): Promise<void> {
  const source = context.store.getSource();
  const text = await serializeProject(source, context.camera.view);
  downloadFile(projectFileName(source.name, "json"), text, "application/json");
}

/** Emits the project as a self-contained TypeScript effect module and downloads it as `<name>.ts`. */
function exportTypeScript(store: Store): void {
  const source = store.getSource();
  let module: string;
  try {
    module = emitProjectModule(source);
  } catch (error) {
    // A graph that fails to compile (mid-edit invalid state) must not crash the editor. Surface it
    // and leave the document untouched.
    reportExportError("content.exportTypeScript", error);
    return;
  }
  downloadFile(projectFileName(source.name, "ts"), module, "text/plain");
}

/** Downloads the library's images, meshes and volumes as `<name>.zip`. */
async function exportZip(store: Store): Promise<void> {
  const source = store.getSource();
  try {
    downloadFile(projectFileName(source.name, "zip"), await libraryZip(source), "application/zip");
  } catch (error) {
    reportExportError("content.exportZip", error);
  }
}

function reportExportError(labelKey: TKey, error: unknown): void {
  window.alert(`${t(labelKey)}: ${errorText(error)}`);
}

/** Reads a picked JSON file and replaces the document (viewport settings reset included - see
 *  {@link replaceDocument}), warning (without touching it) on a bad file and telling the user
 *  about one from a later editor. */
async function importFromFile(file: File | undefined, context: EditorContext): Promise<void> {
  if (file === undefined) {
    return;
  }
  const read = await deserializeProject(await file.text());
  switch (read.kind) {
    case "loaded":
      replaceDocument(context, read.source, read.camera);
      return;
    case "newer":
      window.alert(t("content.loadNewer", { file: file.name, editor: read.editor ?? "?" }));
      return;
    case "unreadable":
      console.warn(`"${file.name}" is not a readable project file`);
  }
}

/**
 * One Examples row, an asset library row with no users to count: a kind-glyph preview, the preset's
 * name, and a guarded load, as a whole-project replace deserves.
 */
function presetRow(context: EditorContext, preset: ProjectPreset): HTMLElement {
  return assetRowElement({
    label: t(preset.labelKey),
    glyph: PRESET_GLYPHS[preset.id] ?? assetIcons.blank,
    className: "content-export__preset-row",
    controls: [
      {
        kind: "confirm",
        glyph: assetIcons.upload,
        label: t("content.applyPreset"),
        title: t(preset.labelKey),
        description: t("content.applyPresetTip"),
        clicks: PRESET_APPLY_CLICKS,
        run: (): void => {
          void applyPreset(context, preset);
        },
      },
    ],
  });
}

/** Loads a preset's bundled JSON and replaces the document with it - the same path a picked JSON
 *  file goes through, viewport settings reset included. */
async function applyPreset(context: EditorContext, preset: ProjectPreset): Promise<void> {
  const loaded = await loadPresetSource(preset);
  replaceDocument(context, loaded.source, loaded.camera);
}

/**
 * The particle import: a Unity package button, a project folder button that reads Unity and Cocos
 * Creator folders, and the list of the effects the last import found, each loaded in place of the
 * project as a preset is.
 */
function importedList(context: EditorContext): {
  title: HTMLElement;
  row: HTMLElement;
  list: HTMLElement;
} {
  const list = createElement("div", { className: "content-export__examples" });
  const show = (projects: readonly ImportedProject[], picked: readonly File[]): void => {
    list.replaceChildren(
      ...(projects.length === 0
        ? [
            createElement("div", {
              className: "content-export__label",
              textContent: noEffectsText(picked),
            }),
          ]
        : projects.map((project) => importedRow(context, project))),
    );
  };
  const read = async (picked: readonly File[]): Promise<void> => {
    if (picked.length === 0) {
      return;
    }
    const projects = await importParticleFiles(
      await Promise.all(
        picked
          .map((file) => ({ file, path: pickedPath(file) }))
          .filter(({ path }) => isImportFile(path))
          .map(async ({ file, path }) => ({
            path,
            bytes: new Uint8Array(await file.arrayBuffer()),
          })),
      ),
    ).catch((error: unknown) => {
      reportExportError("content.importParticles", error);
      return undefined;
    });
    if (projects !== undefined) {
      show(projects, picked);
    }
  };
  const packageInput = hiddenFileInput(".unitypackage", (files) => void read(files));
  const folderInput = hiddenFileInput("", (files) => void read(files));
  folderInput.webkitdirectory = true;
  const packageButton = exportButton(
    assetIcons.upload,
    "content.importUnityPackage",
    "content.importUnityPackageTip",
  );
  packageButton.addEventListener("click", () => packageInput.click());
  const folderButton = exportButton(
    assetIcons.upload,
    "content.importFolder",
    "content.importFolderTip",
  );
  folderButton.addEventListener("click", () => folderInput.click());
  return {
    title: createElement("div", {
      className: "content-group__title",
      textContent: t("content.importParticles"),
    }),
    row: createElement("div", { className: "content-export__row" }, [
      packageButton,
      folderButton,
      packageInput,
      folderInput,
    ]),
    list,
  };
}

/** A file input kept out of sight, opened by a button, that hands its picked files to `pick`. */
function hiddenFileInput(accept: string, pick: (files: readonly File[]) => void): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = accept;
  input.className = "content-sheet__file";
  input.addEventListener("change", () => {
    pick([...(input.files ?? [])]);
    input.value = "";
  });
  return input;
}

/** One found effect: its name, how many notes the import left on it, and a guarded load. */
function importedRow(context: EditorContext, project: ImportedProject): HTMLElement {
  return assetRowElement({
    label: project.name,
    glyph: timelineIcons.burst,
    detail: t("content.importNotes", { count: project.notes.length }),
    className: "content-export__preset-row",
    controls: [
      {
        kind: "confirm",
        glyph: assetIcons.upload,
        label: t("content.applyPreset"),
        title: project.name,
        description: t("content.applyImportedTip"),
        clicks: PRESET_APPLY_CLICKS,
        run: (): void => {
          void applyImported(context, project);
        },
      },
    ],
  });
}

async function applyImported(context: EditorContext, project: ImportedProject): Promise<void> {
  const source = await importedSource(project);
  if (source === undefined) {
    console.warn(`The imported effect "${project.name}" is not a readable project`);
    return;
  }
  replaceDocument(context, source, undefined);
}

/** A picked file's path within the picked folder, or its name when a file was picked. */
function pickedPath(file: File): string {
  return file.webkitRelativePath === "" ? file.name : file.webkitRelativePath;
}

/** What to show when `picked` holds no particle effect: the file or folder picked by name. */
function noEffectsText(picked: readonly File[]): string {
  const [first] = picked;
  if (first === undefined) {
    return t("content.importNoneFiles");
  }
  const folder = first.webkitRelativePath.split("/")[0] ?? "";
  if (folder !== "" && first.webkitRelativePath !== "") {
    return t("content.importNone", { files: folder });
  }
  return picked.length === 1
    ? t("content.importNone", { files: first.name })
    : t("content.importNoneFiles");
}
