import { FX_QUALITY_LEVELS, type FXQualityLevel } from "sparcoon";

/** The bar of each quality level, from the lowest: its x and its top (taller for a higher level). */
const BARS: readonly { readonly x: number; readonly top: number }[] = [
  { x: 3.5, top: 10 },
  { x: 8, top: 6.5 },
  { x: 12.5, top: 3 },
];

/** A 16x16 glyph of three rising bars, one per quality level, those `solid` picks solid and the
 *  others faint. */
function qualityBars(solid: (level: number) => boolean): string {
  const bars = BARS.map(
    ({ x, top }, level) =>
      `<path d="M${x.toString()} 13V${top.toString()}"${solid(level) ? "" : ' opacity="0.3"'}/>`,
  ).join("");
  return `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" aria-hidden="true">${bars}</svg>`;
}

/** The glyph of playing at `level`: its bar and those below it solid. */
export function qualityLevelIcon(level: FXQualityLevel): string {
  const index = FX_QUALITY_LEVELS.indexOf(level);
  return qualityBars((bar) => bar <= index);
}

/** The glyph of being shown from `level` on: its bar and those above it solid. */
export function qualityFromIcon(level: FXQualityLevel): string {
  const index = FX_QUALITY_LEVELS.indexOf(level);
  return qualityBars((bar) => bar >= index);
}
