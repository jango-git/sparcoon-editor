/** Where a camera has to stand to see all that an effect draws, from the side it looks from. */

/** The least and the greatest value along an axis. */
export type Span = readonly [number, number];

/** A box along the axes of a camera: to its right, up, and towards it. */
export interface CameraBox {
  readonly right: Span;
  readonly up: Span;
  readonly backward: Span;
}

/** The share of the half frame left empty around the effect, which spawns at random. */
const MARGIN = 0.1;

/**
 * The real span of something seen as `seen` from `distance` away, `seen` being measured on the plane
 * through the middle and the thing lying within `depth` of it towards the camera. It is no less than
 * the thing takes.
 */
export function realSpan([low, high]: Span, [far, near]: Span, distance: number): Span {
  const atFar = (distance - far) / distance;
  const atNear = (distance - near) / distance;
  return [low * (low < 0 ? atFar : atNear), high * (high > 0 ? atFar : atNear)];
}

export interface CameraFit {
  /** What the camera looks at, along its axes. */
  readonly target: { readonly right: number; readonly up: number; readonly backward: number };
  readonly distance: number;
}

/**
 * The closest a camera can stand to the middle of `boxes` and see each of them whole.
 * `halfWidth` and `halfHeight` are the half sizes of its frame at a distance of 1.
 */
export function cameraFit(
  boxes: readonly CameraBox[],
  halfWidth: number,
  halfHeight: number,
): CameraFit {
  const middle = (axis: keyof CameraBox): number =>
    (Math.min(...boxes.map((box) => box[axis][0])) +
      Math.max(...boxes.map((box) => box[axis][1]))) /
    2;
  const target = { right: middle("right"), up: middle("up"), backward: middle("backward") };
  const reach = ([low, high]: Span, center: number): number =>
    Math.max(center - low, high - center);
  const distance = Math.max(
    ...boxes.map(
      ({ right, up, backward }) =>
        backward[1] -
        target.backward +
        Math.max(
          reach(right, target.right) / (halfWidth * (1 - MARGIN)),
          reach(up, target.up) / (halfHeight * (1 - MARGIN)),
        ),
    ),
  );
  return { target, distance };
}
