/**
 * The images made of a baked sheet: the color and the normals that are switched on, each with the
 * transparency or without it. The sheet itself stays as it is.
 */

import type { Rgb } from "../util/color";
import { CHANNELS, COLORS } from "../util/pixelChannels";
import type { RgbaImage } from "../util/png";
import type { SpriteSheetSettings } from "./spriteSheet";
import type { SpriteSheet } from "./spriteSheetPixels";

export type SpriteSheetSwitches = Pick<
  SpriteSheetSettings,
  "color" | "colorAlpha" | "normals" | "normalsAlpha"
>;

export interface SpriteSheetImages {
  /** Absent when switched off. */
  readonly color: RgbaImage | undefined;
  /** Absent when switched off. */
  readonly normals: RgbaImage | undefined;
  /** The color of all frames together, sRGB in `0..1`, weighted by the opacity. */
  readonly averageColor: Rgb;
  /** What the Additivity of the material showing the sheet is set to, `0..1`. */
  readonly additivity: number;
  readonly warnings: readonly SpriteSheetImageWarning[];
}

export type SpriteSheetImageWarning =
  /** Additive and covering light are mixed too much for one additivity. */
  | "mixed"
  /** No image has the transparency, and the effect is not light alone. */
  | "opaque";

/** Makes the images of `sheet`. One that a change of the switches leaves as it was stays the same
 *  object, and one that needs no change is the sheet's own. */
export class SpriteSheetImageMaker {
  private readonly color = new LastImage();
  private readonly normals = new LastImage();

  constructor(private readonly sheet: Pick<SpriteSheet, "color" | "normals" | "light">) {}

  public make(switches: SpriteSheetSwitches): SpriteSheetImages {
    const { light } = this.sheet;
    const isTransparent =
      (switches.color && switches.colorAlpha) || (switches.normals && switches.normalsAlpha);
    /* Black hides nothing only where the sheet just adds light. */
    const additivity = switches.color && !isTransparent ? 1 : light.additivity();
    const fits = light.fits(additivity);
    return {
      color: switches.color ? this.colorImage(switches.colorAlpha, isTransparent) : undefined,
      normals: switches.normals ? this.normalsImage(switches.normalsAlpha) : undefined,
      averageColor: light.averageColor(),
      additivity,
      warnings: isTransparent ? (fits ? [] : ["mixed"]) : switches.color && fits ? [] : ["opaque"],
    };
  }

  /** Without its own transparency the color lies over black, or is opaque next to normals that have
   *  it. */
  private colorImage(hasAlpha: boolean, isTransparent: boolean): RgbaImage {
    const { color } = this.sheet;
    if (hasAlpha) {
      return color;
    }
    return this.color.of(isTransparent ? opaqueColor : colorOverBlack, color);
  }

  private normalsImage(hasAlpha: boolean): RgbaImage | undefined {
    const { color, normals } = this.sheet;
    return hasAlpha && normals !== undefined
      ? this.normals.of(withOpacityOf, color, normals)
      : normals;
  }
}

/** The image made last, kept while the same `make` is asked for. The sources must stay the same. */
class LastImage {
  private made: { readonly make: unknown; readonly image: RgbaImage } | undefined;

  public of<S extends readonly RgbaImage[]>(
    make: (...sources: S) => RgbaImage,
    ...sources: S
  ): RgbaImage {
    if (this.made?.make !== make) {
      this.made = { make, image: make(...sources) };
    }
    return this.made.image;
  }
}

/** `color` with its colors as they are, stretched under what was transparent. */
function opaqueColor(color: RgbaImage): RgbaImage {
  const pixels = color.pixels.slice();
  for (let at = COLORS; at < pixels.length; at += CHANNELS) {
    pixels[at] = 255;
  }
  return { ...color, pixels };
}

function colorOverBlack(color: RgbaImage): RgbaImage {
  const pixels = color.pixels.slice();
  for (let at = 0; at < pixels.length; at += CHANNELS) {
    const opacity = (pixels[at + COLORS] as number) / 255;
    for (let channel = at; channel < at + COLORS; channel += 1) {
      pixels[channel] = Math.round((pixels[channel] as number) * opacity);
    }
    pixels[at + COLORS] = 255;
  }
  return { ...color, pixels };
}

function withOpacityOf(color: RgbaImage, normals: RgbaImage): RgbaImage {
  const pixels = normals.pixels.slice();
  for (let at = COLORS; at < pixels.length; at += CHANNELS) {
    pixels[at] = color.pixels[at] as number;
  }
  return { ...normals, pixels };
}
