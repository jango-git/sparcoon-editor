/**
 * The SDF baker: a screen of the Content sheet, in place of its blocks, that bakes a mesh asset into
 * a volume asset. The 3D view of the bake fills the left side, the settings take the right, and
 * what belongs to the view alone sits over it. It keeps nothing of its own - each opening starts from the mesh's defaults,
 * and only a bake added to the library stays.
 */

import { atlasLayout } from "../domain/volumeAtlas";
import { bakeGridSize, VOLUME_RESOLUTION_RANGE, type VolumeBakeMode } from "../domain/volumeBake";
import { t } from "../i18n";
import type { MeshAsset } from "../model/editorState";
import type { Store } from "../model/store";
import { VolumeBakeSession } from "../model/volumeBakeSession";
import { VolumeBakePreview } from "../render/volumeBakePreview";
import {
  bakerBackButton,
  bakerButton,
  bakerLayout,
  overlayField,
  runButton,
  withTip,
} from "./bakerLayout";
import { NumberControl } from "./components/numberControl";
import { createSegmentedControl } from "./components/segmentedControl";
import { createElement } from "./dom";
import { actionIcons, assetIcons } from "./icons";
import { axisRow, axisTriplet, readTriplet, setTriplet } from "./panels/axisFields";
import { numberRow, setRowsHidden, SETTINGS_ROW } from "./panels/settingsRows";
import { field } from "./primitives/field";

export interface VolumeBaker {
  readonly element: HTMLElement;
  /** Starts baking `mesh` afresh. */
  open(mesh: MeshAsset): void;
  /** Ends the bake, dropping what was not added. */
  close(): void;
}

/** `onBack` closes the baker and returns to the sheet's blocks: after a volume is added, or when the
 *  user leaves. */
export function createVolumeBaker(store: Store, onBack: () => void): VolumeBaker {
  const session = new VolumeBakeSession(store);

  const commitBox = (): void =>
    session.setSettings({ boxMin: readTriplet(boxMin), boxMax: readTriplet(boxMax) });
  const boxMin = axisTriplet({ step: 0.01, precision: 3, compact: true }, commitBox, commitBox);
  const boxMax = axisTriplet({ step: 0.01, precision: 3, compact: true }, commitBox, commitBox);
  const resolution = numberRow(
    t("baker.resolution"),
    64,
    { ...VOLUME_RESOLUTION_RANGE, step: 1, precision: 0 },
    (value) => session.setSettings({ resolution: value }),
  );
  const band = numberRow(t("baker.band"), 0.1, { min: 0.0001, step: 0.01, precision: 3 }, (value) =>
    session.setSettings({ band: value }),
  );
  const mode = createSegmentedControl<VolumeBakeMode>(
    [
      { key: "solid", label: t("baker.solid"), description: t("baker.solidTip") },
      { key: "shell", label: t("baker.shell"), description: t("baker.shellTip") },
    ],
    "solid",
    (key) => session.setSettings({ mode: key }),
  );
  const thickness = numberRow(
    t("baker.thickness"),
    0,
    { min: 0, step: 0.01, precision: 3 },
    (value) => session.setSettings({ thickness: value }),
  );
  const level = new NumberControl({
    value: 0,
    step: 0.01,
    precision: 3,
    onChange: (value): void => session.setLevel(value),
    live: (value): void => session.setLevel(value),
  });

  const source = createElement("div", { className: "baker__note" });
  const grid = createElement("div", { className: "baker__note" });
  const openMesh = createElement("div", {
    className: "baker__note baker__note--warning",
    textContent: t("baker.openMesh"),
  });
  const fit = bakerButton(assetIcons.mesh, "baker.fit", "baker.fitTip");
  fit.addEventListener("click", () => session.fitBox());
  const back = bakerBackButton("baker.backTip", onBack);
  const reset = bakerButton(actionIcons.undo, "baker.reset", "baker.resetTip");
  reset.addEventListener("click", () => session.reset());
  const bake = runButton(assetIcons.bakeVolume, "baker.bake", "baker.bakeTip", {
    start: () => void session.runBake(),
    stop: () => session.stopBake(),
  });
  const add = bakerButton(assetIcons.download, "baker.add", "baker.addTip");
  add.addEventListener("click", () => {
    void session.addToLibrary().then(() => {
      if (session.get() === undefined) {
        onBack();
      }
    });
  });

  // The level is the view's alone, so it sits over the view, as the main preview's cards do.
  const levelCard = overlayField("baker.level", "baker.levelTip", level.element);
  const view = createElement("div", { className: "baker__view" }, [levelCard]);
  new VolumeBakePreview(view, session);

  const element = bakerLayout({
    title: "baker.title",
    view,
    form: [
      source,
      createElement("div", { className: "preview-settings" }, [
        withTip(axisRow(t("baker.boxMin"), boxMin), "baker.boxMin", "baker.boxTip"),
        withTip(axisRow(t("baker.boxMax"), boxMax), "baker.boxMax", "baker.boxTip"),
        withTip(resolution.element, "baker.resolution", "baker.resolutionTip"),
        withTip(band.element, "baker.band", "baker.bandTip"),
        withTip(field(t("baker.mode"), mode.element, SETTINGS_ROW), "baker.mode", "baker.modeTip"),
        withTip(thickness.element, "baker.thickness", "baker.thicknessTip"),
      ]),
      fit,
      grid,
      openMesh,
    ],
    actions: [
      createElement("div", { className: "content-export__row" }, [reset, bake.element]),
      add,
    ],
    back,
  });

  session.subscribe(() => {
    const state = session.get();
    if (state === undefined) {
      return;
    }
    const { settings } = state;
    source.textContent = t("baker.source", { mesh: state.mesh.label });
    setTriplet(boxMin, settings.boxMin);
    setTriplet(boxMax, settings.boxMax);
    resolution.setValue(settings.resolution);
    band.setValue(settings.band);
    mode.setValue(settings.mode);
    thickness.setValue(settings.thickness);
    setRowsHidden([thickness.element], settings.mode !== "shell");
    level.setValue(state.level);
    const size = bakeGridSize(settings);
    const atlas = atlasLayout(size);
    grid.textContent = t("baker.grid", {
      size: size.join("x"),
      kilobytes: String(Math.ceil((size[0] * size[1] * size[2]) / 1024)),
      atlas: `${String(atlas.width)}x${String(atlas.height)}`,
    });
    openMesh.hidden = state.closed;
    bake.show(state.progress);
    add.disabled = state.baked === undefined;
  });

  return {
    element,
    open: (mesh): void => session.start(mesh),
    close: (): void => session.close(),
  };
}
