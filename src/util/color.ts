/**
 * Color conversions. The engine stores linear RGBA, authoring is in sRGB, so controls hold sRGB and
 * convert at the boundary. Alpha is not gamma-encoded. Tuples have channels in 0..1.
 */

import { clamp01 } from "./math";

export type Rgb = readonly [number, number, number];
export type Rgba = readonly [number, number, number, number];

/** One sRGB channel (0..1) as linear (0..1). */
export function srgbToLinear(channel: number): number {
  const value = clamp01(channel);
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** One linear channel (0..1) as sRGB (0..1). */
export function linearToSrgb(channel: number): number {
  const value = clamp01(channel);
  return value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
}

/** Linear RGBA as sRGB RGBA, alpha unchanged. */
export function linearToSrgbRgba(rgba: Rgba): Rgba {
  return [linearToSrgb(rgba[0]), linearToSrgb(rgba[1]), linearToSrgb(rgba[2]), clamp01(rgba[3])];
}

/** sRGB RGBA as linear RGBA, alpha unchanged. */
export function srgbToLinearRgba(rgba: Rgba): Rgba {
  return [srgbToLinear(rgba[0]), srgbToLinear(rgba[1]), srgbToLinear(rgba[2]), clamp01(rgba[3])];
}

/** HSV (`hue` in 0..360, `saturation` and `brightness` in 0..1) as sRGB in 0..1. */
export function hsvToRgb(hue: number, saturation: number, brightness: number): Rgb {
  const hueSector = (((hue % 360) + 360) % 360) / 60;
  const chroma = brightness * saturation;
  const secondary = chroma * (1 - Math.abs((hueSector % 2) - 1));
  const matchOffset = brightness - chroma;
  const [red, green, blue] =
    hueSector < 1
      ? [chroma, secondary, 0]
      : hueSector < 2
        ? [secondary, chroma, 0]
        : hueSector < 3
          ? [0, chroma, secondary]
          : hueSector < 4
            ? [0, secondary, chroma]
            : hueSector < 5
              ? [secondary, 0, chroma]
              : [chroma, 0, secondary];
  return [red + matchOffset, green + matchOffset, blue + matchOffset];
}

/** The hue in degrees (0..360) of an sRGB color whose `max - min` channel spread is `delta > 0`. */
function hueOf(red: number, green: number, blue: number, max: number, delta: number): number {
  let sector: number;
  if (max === red) {
    sector = ((green - blue) / delta) % 6;
  } else if (max === green) {
    sector = (blue - red) / delta + 2;
  } else {
    sector = (red - green) / delta + 4;
  }
  const hue = sector * 60;
  return hue < 0 ? hue + 360 : hue;
}

/** sRGB in 0..1 as HSV `[hue (0..360), saturation (0..1), brightness (0..1)]`. */
export function rgbToHsv(red: number, green: number, blue: number): [number, number, number] {
  const max = Math.max(red, green, blue);
  const delta = max - Math.min(red, green, blue);
  const hue = delta === 0 ? 0 : hueOf(red, green, blue, max, delta);
  const saturation = max === 0 ? 0 : delta / max;
  return [hue, saturation, max];
}

/** sRGB in 0..1 as HSL `[hue (0..360), saturation (0..1), lightness (0..1)]`. */
export function rgbToHsl(red: number, green: number, blue: number): [number, number, number] {
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  const lightness = (max + min) / 2;
  if (delta === 0) {
    return [0, 0, lightness];
  }
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  return [hueOf(red, green, blue, max, delta), saturation, lightness];
}

/**
 * HSL (`hue` in 0..360, `saturation` and `lightness` in 0..1) as sRGB in 0..1. Each channel reads a
 * hue fraction shifted by a third. Only a fraction outside [0, 1] is folded back, so an exact
 * boundary such as 2/3 keeps its value.
 */
export function hslToRgb(hue: number, saturation: number, lightness: number): Rgb {
  if (saturation === 0) {
    return [lightness, lightness, lightness];
  }
  const upper =
    lightness < 0.5
      ? lightness * (1 + saturation)
      : lightness + saturation - lightness * saturation;
  const lower = 2 * lightness - upper;
  const channelAt = (hueFraction: number): number => {
    const wrapped =
      hueFraction < 0 ? hueFraction + 1 : hueFraction > 1 ? hueFraction - 1 : hueFraction;
    if (wrapped < 1 / 6) {
      return lower + (upper - lower) * 6 * wrapped;
    }
    if (wrapped < 1 / 2) {
      return upper;
    }
    if (wrapped < 2 / 3) {
      return lower + (upper - lower) * (2 / 3 - wrapped) * 6;
    }
    return lower;
  };
  const hueFraction = hue / 360;
  return [channelAt(hueFraction + 1 / 3), channelAt(hueFraction), channelAt(hueFraction - 1 / 3)];
}

/** One channel in 0..1 as two hex digits. */
function hexByte(channel: number): string {
  return Math.round(clamp01(channel) * 255)
    .toString(16)
    .padStart(2, "0");
}

/** sRGB in 0..1 as `#rrggbb`, or as `#rrggbbaa` with `alpha`. */
export function rgbToHex(rgb: Rgb, alpha?: number): string {
  const base = `#${hexByte(rgb[0])}${hexByte(rgb[1])}${hexByte(rgb[2])}`;
  return alpha === undefined ? base : `${base}${hexByte(alpha)}`;
}

/**
 * `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`, with or without `#`, as sRGB RGBA in 0..1, or
 * `undefined` for any other text.
 */
export function parseHex(input: string): Rgba | undefined {
  const hex = input.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]+$/.test(hex)) {
    return undefined;
  }
  const expand = (hexSegment: string): number =>
    parseInt(hexSegment.length === 1 ? hexSegment + hexSegment : hexSegment, 16) / 255;
  if (hex.length === 3 || hex.length === 4) {
    const alpha = hex.length === 4 ? expand(hex.charAt(3)) : 1;
    return [expand(hex.charAt(0)), expand(hex.charAt(1)), expand(hex.charAt(2)), alpha];
  }
  if (hex.length === 6 || hex.length === 8) {
    const alpha = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
    return [
      parseInt(hex.slice(0, 2), 16) / 255,
      parseInt(hex.slice(2, 4), 16) / 255,
      parseInt(hex.slice(4, 6), 16) / 255,
      alpha,
    ];
  }
  return undefined;
}

/** A CSS `rgba()` string of sRGB in 0..1 and `alpha`. */
export function cssRgba(rgb: Rgb, alpha = 1): string {
  const to255 = (channel: number): number => Math.round(clamp01(channel) * 255);
  return `rgba(${to255(rgb[0])}, ${to255(rgb[1])}, ${to255(rgb[2])}, ${clamp01(alpha)})`;
}
