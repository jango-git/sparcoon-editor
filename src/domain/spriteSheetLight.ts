/** The light of a sheet's pixels: their average color, and the one additivity that fits them. */

import type { Rgb } from "../util/color";

/** An additivity this close to 0 or 1 is read as it. */
const ADDITIVITY_SNAP = 0.02;
/** The root mean square error of the opacity, relative to it, past which a sheet is mixed. */
const MIXED_ERROR = 0.15;

/** Sums a set of pixels up. */
export class SheetLight {
  private readonly color: [number, number, number] = [0, 0, 0];
  private opacity = 0;
  private opacitySquared = 0;
  private opacityCoverage = 0;
  private coverageSquared = 0;

  public add(red: number, green: number, blue: number, opacity: number, coverage: number): void {
    this.color[0] += red;
    this.color[1] += green;
    this.color[2] += blue;
    this.opacity += opacity;
    this.opacitySquared += opacity * opacity;
    this.opacityCoverage += opacity * coverage;
    this.coverageSquared += coverage * coverage;
  }

  /** sRGB in `0..1`, weighted by the opacity. */
  public averageColor(): Rgb {
    const [red, green, blue] = this.color;
    const total = Math.max(this.opacity, Number.MIN_VALUE);
    return [red / total, green / total, blue / total];
  }

  /** The additivity by least squares of the coverage. */
  public additivity(): number {
    const total = this.opacitySquared;
    const fitted = total > 0 ? 1 - this.opacityCoverage / total : 0;
    if (fitted < ADDITIVITY_SNAP) {
      return 0;
    }
    return fitted > 1 - ADDITIVITY_SNAP ? 1 : Math.round(fitted * 100) / 100;
  }

  /** Whether the pixels are close enough to `additivity`. */
  public fits(additivity: number): boolean {
    const total = this.opacitySquared;
    const kept = 1 - additivity;
    const squaredError =
      kept * kept * total - 2 * kept * this.opacityCoverage + this.coverageSquared;
    return total === 0 || Math.sqrt(Math.max(0, squaredError) / total) <= MIXED_ERROR;
  }
}
