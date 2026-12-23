/**
 * The sprite sheet bake for the agent: the project's settings and the baked PNG, as the Content
 * screen's sprite sheet screen makes it.
 */

import { SPRITE_SHEET_KEYS, type SpriteSheetSettings } from "../domain/spriteSheet";
import type { ViewportView } from "../domain/viewportView";
import { ProjectSpriteSheet } from "../model/projectSpriteSheet";
import {
  type BakeSpriteSheet,
  type FitBakeCamera,
  SpriteSheetBakeError,
  type SpriteSheetBakeProblem,
} from "../model/spriteSheetBake";
import { BakedSpriteSheet, type SpriteSheetOutputWarning } from "../model/spriteSheetOutput";
import type { Store } from "../model/store";
import { bytesToBase64 } from "../util/bytes";
import { rgbToHex } from "../util/color";
import { encodeRgbaPng, PNG_DATA_URL_PREFIX, type RgbaImage } from "../util/png";
import { copyPlainData, requireKnownKeys } from "./arguments.Internal";
import { AgentError } from "./errors";

export interface SpriteSheetView {
  /**
   * The color as a PNG data URL, with straight alpha. Present with `color` on. It has the preview's
   * light, or none with `normals` on. Without `colorAlpha` it is opaque: over black, or with its
   * edges stretched when the normals have the transparency.
   */
  readonly png?: string;
  /** The normals laid out as the color, a PNG data URL of an image that holds data. Present with
   *  `normals` on, and opaque without `normalsAlpha`. */
  readonly normalsPng?: string;
  /**
   * The motion between the frames for the Motion UV node, a PNG data URL of an image that holds data,
   * laid out as the color on fewer pixels. Present with `motion` on and two frames or more.
   */
  readonly motionPng?: string;
  /** What to set the Strength of the Motion UV node to. Present with `motionPng`. */
  readonly motionStrength?: number;
  /** The average color of the effect as `"#rrggbb"` (sRGB), to use in place of the color image.
   *  Present with `color` off. */
  readonly averageColor?: string;
  /** What to set the Additivity Factor of the material showing the sheet to. */
  readonly additivity: number;
  /** The width and height, in world units, of a plane that shows a cell at the effect's size. Left
   *  out when the effect's origin is not in front of the camera. */
  readonly planeSize?: readonly [number, number];
  /** From the effect's origin to that plane's center, the plane facing the bake's camera. */
  readonly offset?: readonly [number, number, number];
  /**
   * `"clipped"`: the effect reaches the edge of the camera's view. `"enlarged"`: it takes fewer
   * pixels than a cell has. `"unfinished"`: the last frame is not empty. `"mixed"`: glow and smoke
   * together, which one additivity fits only roughly. `"opaque"`: no image has the transparency,
   * and the effect is not light alone. With `normals` on also `"unlit"`: an object has no lighting
   * node. With both images on also `"glow"`: an Emission is in the color, so the light dims it, and
   * `"recolored"`: a graph changes the color after its lighting node, which now comes before. With
   * `motion` on also `"mismatched"`: the motion does not take some frames to the next ones, which
   * then show doubled.
   */
  readonly warnings: readonly SpriteSheetOutputWarning[];
}

export interface SpriteSheetApi {
  /**
   * The project's bake settings, or the defaults for the viewport's camera when it has none. Frame
   * `i` is taken `start + duration * i / frames` seconds into playback.
   */
  get(): SpriteSheetSettings;
  /**
   * Changes the project's bake settings (one undo step) and returns them. `leftOut` lists the ids of
   * the emitters and meshes that play but are not drawn. Of `color` and `normals`, the images the
   * bake gives, one is always on.
   *
   * What `patch` leaves out follows it. `duration` and `fps` set the frames, and `frames` sets the
   * `fps`, or the `duration` when it comes with `fps`. The grid is chosen for the frames, and one
   * side of it for the other. When the grid cannot hold the frames `fps` asks for, `frames` is as
   * many as it holds and `fps` stays as asked.
   */
  set(patch: Partial<SpriteSheetSettings>): SpriteSheetSettings;
  /**
   * Moves the bake's camera to see the whole effect from the side it looks from (one undo step) and
   * returns the settings. The effect is played over the time span of the bake and rewound, without
   * the objects of `leftOut`. An edit meanwhile rejects it.
   */
  fitCamera(): Promise<SpriteSheetSettings>;
  /**
   * Bakes the effect with those settings, at High quality from the start of playback, and rewinds
   * it. A project without settings gets the defaults saved, as one undo step. Particles spawn at
   * random, so each bake differs. An edit during the bake rejects it.
   */
  bake(): Promise<SpriteSheetView>;
}

const PROBLEMS: Readonly<Record<SpriteSheetBakeProblem, string>> = {
  empty: "Nothing is drawn in any of the frames.",
  edited: "The project was edited meanwhile.",
  busy: "Another sprite sheet is being baked, or its camera is being fitted.",
};

export function createSpriteSheetApi(
  store: Store,
  viewportView: () => ViewportView,
  bake: BakeSpriteSheet,
  fit: FitBakeCamera,
): SpriteSheetApi {
  const project = new ProjectSpriteSheet(store, viewportView);
  return {
    get: () => structuredClone(project.get()),

    set: (patch): SpriteSheetSettings => {
      requireKnownKeys("patch", patch, SPRITE_SHEET_KEYS);
      requireObjects(store, patch.leftOut);
      const problem = project.change(copyPlainData("patch", patch));
      if (problem !== undefined) {
        throw new AgentError("invalid_argument", `${problem}.`);
      }
      return structuredClone(project.get());
    },

    fitCamera: async (): Promise<SpriteSheetSettings> => {
      project.change({ camera: await fit(project.get()).catch(rethrow) });
      return structuredClone(project.get());
    },

    bake: async (): Promise<SpriteSheetView> => {
      const settings = project.saved();
      const baked = await bake(settings).catch(rethrow);
      const { color, normals, motion, averageColor, additivity, planeSize, offset, warnings } =
        new BakedSpriteSheet(baked).output(settings);
      return {
        ...(color === undefined
          ? { averageColor: rgbToHex(averageColor) }
          : { png: await pngDataUrl(color) }),
        ...(normals === undefined ? {} : { normalsPng: await pngDataUrl(normals) }),
        ...(motion === undefined
          ? {}
          : { motionPng: await pngDataUrl(motion.image), motionStrength: motion.strength }),
        additivity,
        ...(planeSize === undefined ? {} : { planeSize }),
        ...(offset === undefined ? {} : { offset }),
        warnings,
      };
    },
  };
}

function rethrow(error: unknown): never {
  throw error instanceof SpriteSheetBakeError
    ? new AgentError("rejected", PROBLEMS[error.problem])
    : error;
}

async function pngDataUrl(image: RgbaImage): Promise<string> {
  return PNG_DATA_URL_PREFIX + bytesToBase64(await encodeRgbaPng(image));
}

function requireObjects(store: Store, ids: readonly string[] | undefined): void {
  const { emitters, meshes } = store.getSource().scene;
  const known = new Set([...emitters, ...meshes].map(({ id }) => id));
  const unknown = Array.isArray(ids) ? ids.find((id) => !known.has(id)) : undefined;
  if (unknown !== undefined) {
    throw new AgentError("not_found", `No emitter or mesh "${String(unknown)}".`);
  }
}
