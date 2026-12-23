/** The settings form of the sprite sheet screen: the time span, the sheet, the images it gives and
 *  how it is shot. */

import {
  hasNextFrames,
  SPRITE_SHEET_DURATION_RANGE,
  SPRITE_SHEET_FPS_RANGE,
  SPRITE_SHEET_GRID_LIMIT,
  SPRITE_SHEET_SIZES,
  SPRITE_SHEET_START_LIMIT,
  type SpriteSheetSettings,
} from "../domain/spriteSheet";
import { spriteSheetFps } from "../domain/spriteSheetPatch";
import { t, type TKey } from "../i18n";
import { withTip } from "./bakerLayout";
import { Dropdown } from "./components/dropdown";
import { createSwitchControl } from "./components/switchControl";
import { createElement } from "./dom";
import { axisRow } from "./panels/axisFields";
import { cameraFields } from "./panels/cameraFields";
import { numberRow, sectionTitle, SETTINGS_ROW } from "./panels/settingsRows";
import { field } from "./primitives/field";

export interface SpriteSheetForm {
  readonly element: HTMLElement;
  show(settings: SpriteSheetSettings): void;
}

export function createSpriteSheetForm({
  onChange,
  onLiveChange,
}: {
  /** Gets each setting as it is edited. */
  readonly onChange: (patch: Partial<SpriteSheetSettings>) => void;
  /** Gets the camera at each step of a scrub. */
  readonly onLiveChange: (patch: Partial<SpriteSheetSettings>) => void;
}): SpriteSheetForm {
  const integer = { min: 1, step: 1, precision: 0 };

  const start = numberRow(
    t("spriteSheet.start"),
    0,
    { min: 0, max: SPRITE_SHEET_START_LIMIT, step: 0.05, precision: 2 },
    (value) => onChange({ start: value }),
  );
  const duration = numberRow(
    t("spriteSheet.duration"),
    1,
    { ...SPRITE_SHEET_DURATION_RANGE, step: 0.05, precision: 2 },
    (value) => onChange({ duration: value }),
  );
  const fps = numberRow(
    t("spriteSheet.fps"),
    30,
    { ...SPRITE_SHEET_FPS_RANGE, step: 1, precision: 2 },
    (value) => onChange({ fps: value }),
  );
  const size = new Dropdown({
    options: SPRITE_SHEET_SIZES.map((side) => ({
      value: String(side),
      label: `${String(side)} x ${String(side)}`,
    })),
    value: "2048",
    onChange: (value): void => {
      const side = SPRITE_SHEET_SIZES.find((candidate) => String(candidate) === value);
      if (side !== undefined) {
        onChange({ size: side });
      }
    },
  });
  const columns = numberRow(
    t("spriteSheet.columns"),
    8,
    { ...integer, max: SPRITE_SHEET_GRID_LIMIT },
    (value) => onChange({ columns: value }),
  );
  const rows = numberRow(
    t("spriteSheet.rows"),
    8,
    { ...integer, max: SPRITE_SHEET_GRID_LIMIT },
    (value) => onChange({ rows: value }),
  );
  const frames = numberRow(
    t("spriteSheet.frames"),
    64,
    { ...integer, max: SPRITE_SHEET_GRID_LIMIT ** 2 },
    (value) => onChange({ frames: value }),
  );
  const cell = createElement("span", { className: "baker__value" });
  const camera = cameraFields(
    { compact: true, precision: 2 },
    (view) => onChange({ camera: view }),
    (view) => onLiveChange({ camera: view }),
  );
  const cutByScene = createSwitchControl({
    title: t("spriteSheet.cutByScene"),
    description: t("spriteSheet.cutBySceneTip"),
    value: false,
    onChange: (on) => onChange({ cutByScene: on }),
  });
  const color = imageRow(
    {
      label: "spriteSheet.color",
      tip: "spriteSheet.colorTip",
      alphaTip: "spriteSheet.colorAlphaTip",
    },
    (on) => onChange({ color: on }),
    (on) => onChange({ colorAlpha: on }),
  );
  const normals = imageRow(
    {
      label: "spriteSheet.normals",
      tip: "spriteSheet.normalsTip",
      alphaTip: "spriteSheet.normalsAlphaTip",
    },
    (on) => onChange({ normals: on }),
    (on) => onChange({ normalsAlpha: on }),
  );
  const motion = createSwitchControl({
    title: t("spriteSheet.motion"),
    description: t("spriteSheet.motionTip"),
    value: false,
    onChange: (on) => onChange({ motion: on }),
  });

  return {
    element: createElement("div", { className: "preview-settings" }, [
      sectionTitle(t("spriteSheet.time")),
      withTip(start.element, "spriteSheet.start", "spriteSheet.startTip"),
      withTip(duration.element, "spriteSheet.duration", "spriteSheet.durationTip"),
      withTip(fps.element, "spriteSheet.fps", "spriteSheet.fpsTip"),
      withTip(frames.element, "spriteSheet.frames", "spriteSheet.framesTip"),
      sectionTitle(t("spriteSheet.sheet")),
      withTip(columns.element, "spriteSheet.columns", "spriteSheet.columnsTip"),
      withTip(rows.element, "spriteSheet.rows", "spriteSheet.rowsTip"),
      field(t("spriteSheet.size"), size.element, SETTINGS_ROW),
      withTip(
        field(t("spriteSheet.cell"), cell, SETTINGS_ROW),
        "spriteSheet.cell",
        "spriteSheet.cellTip",
      ),
      sectionTitle(t("spriteSheet.images")),
      color.element,
      normals.element,
      field(t("spriteSheet.motion"), motion.element, SETTINGS_ROW),
      sectionTitle(t("spriteSheet.camera")),
      axisRow(t("field.position"), camera.position),
      axisRow(t("viewport.cameraTarget"), camera.target),
      field(t("viewport.cameraFov"), camera.fov.element, SETTINGS_ROW),
      field(t("spriteSheet.cutByScene"), cutByScene.element, SETTINGS_ROW),
    ]),
    show: (settings): void => {
      start.setValue(settings.start);
      duration.setValue(settings.duration);
      fps.setValue(spriteSheetFps(settings));
      size.setValue(String(settings.size));
      columns.setValue(settings.columns);
      rows.setValue(settings.rows);
      frames.setValue(settings.frames);
      cell.textContent = [settings.columns, settings.rows]
        .map((cells) => String(Math.round(settings.size / cells)))
        .join(" x ");
      camera.show(settings.camera);
      cutByScene.set(settings.cutByScene);
      color.show(settings.color, settings.colorAlpha, !settings.normals);
      normals.show(settings.normals, settings.normalsAlpha, !settings.color);
      motion.set(settings.motion);
      motion.setDisabled(!hasNextFrames(settings));
    },
  };
}

interface ImageRow {
  readonly element: HTMLElement;
  /** `isOnly` keeps the image on: it is the only one the bake gives. */
  show(on: boolean, alpha: boolean, isOnly: boolean): void;
}

/** The switch of an image the bake gives, and beside it the one of its transparency while it is on. */
function imageRow(
  texts: { readonly label: TKey; readonly tip: TKey; readonly alphaTip: TKey },
  onChange: (on: boolean) => void,
  onAlphaChange: (on: boolean) => void,
): ImageRow {
  const image = createSwitchControl({
    title: t(texts.label),
    description: t(texts.tip),
    value: false,
    onChange,
  });
  const alpha = createSwitchControl({
    title: t("spriteSheet.alpha"),
    description: t(texts.alphaTip),
    value: false,
    onChange: onAlphaChange,
  });
  const alphaField = field(t("spriteSheet.alpha"), alpha.element, {
    rowClassName: "baker__image-alpha",
    labelClassName: SETTINGS_ROW.labelClassName,
  });
  const controls = createElement("div", { className: "preview-settings__value" }, [
    image.element,
    alphaField,
  ]);
  return {
    element: field(t(texts.label), controls, SETTINGS_ROW),
    show: (on, hasAlpha, isOnly): void => {
      image.set(on);
      image.setDisabled(isOnly);
      alpha.set(hasAlpha);
      alphaField.hidden = !on;
    },
  };
}
