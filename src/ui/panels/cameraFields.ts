/** The fields of a camera: its position, the point it looks at and its vertical field of view. */

import { DEFAULT_VIEWPORT_VIEW, type ViewportView } from "../../domain/viewportView";
import { NumberControl } from "../components/numberControl";
import { type AxisTriplet, axisTriplet, readTriplet, setTriplet } from "./axisFields";

const FOV_RANGE = { min: 1, max: 179 } as const;

export interface CameraFields {
  readonly position: AxisTriplet;
  readonly target: AxisTriplet;
  readonly fov: NumberControl;
  show(view: ViewportView): void;
}

/** Fields that call `onChange` at the end of an edit and `live` on each scrub step. */
export function cameraFields(
  options: { readonly compact?: boolean; readonly precision?: number },
  onChange: (view: ViewportView) => void,
  live: (view: ViewportView) => void,
): CameraFields {
  const read = (): ViewportView => ({
    position: readTriplet(position),
    target: readTriplet(target),
    fov: fov.value,
  });
  const commit = (): void => onChange(read());
  const scrub = (): void => live(read());
  const position = axisTriplet({ step: 0.05, ...options }, commit, scrub);
  const target = axisTriplet({ step: 0.05, ...options }, commit, scrub);
  const fov = new NumberControl({
    value: DEFAULT_VIEWPORT_VIEW.fov,
    ...FOV_RANGE,
    step: 1,
    precision: 1,
    onChange: commit,
    live: scrub,
  });
  return {
    position,
    target,
    fov,
    show: (view): void => {
      setTriplet(position, view.position);
      setTriplet(target, view.target);
      fov.setValue(view.fov);
    },
  };
}
