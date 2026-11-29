import { FX_QUALITY_LEVELS, fxGetQuality, type FXQualityLevel } from "sparcoon";

/**
 * Whether the quality level now is above `built`, the one a runtime emitter or mesh was built at.
 * What the runtime builds only at some levels (a shadow's depth material) then needs a rebuild,
 * while a lower level applies in place.
 */
export function qualityRaisedAbove(built: FXQualityLevel): boolean {
  return FX_QUALITY_LEVELS.indexOf(fxGetQuality()) > FX_QUALITY_LEVELS.indexOf(built);
}
