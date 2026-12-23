/**
 * Optical flow between two images: for each point halfway between them, the way its content goes
 * from the one to the other. Pyramidal Lucas-Kanade on a window, both images warped halfway toward
 * each other.
 */

/** A square image of `side` pixels, a power of two, one plane of values per channel. */
export interface FlowImage {
  readonly side: number;
  readonly channels: readonly Float32Array[];
}

/** Vectors of a square grid of `side` points, in the pixels of the grid. */
export interface FlowField {
  readonly side: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
}

/** The side of the coarsest level, which finds motion of up to a sixth of the image. */
const COARSEST_SIDE = 32;
const ITERATIONS = 3;
/** How far the window of a point reaches, in pixels of its level. */
const WINDOW_RADIUS = 4;
const SMOOTHING_RADIUS = 3;
/** The longest step of an iteration, in pixels of its level. */
const STEP_LIMIT = 1;
/** Keeps a window without detail at the vector of the coarser level. */
const DAMPING = 1e-4;

/** The flow from `from` to `to`, images of one side with the same channels. */
export function opticalFlow(from: FlowImage, to: FlowImage): FlowField {
  const levels = [{ from, to }];
  for (let level = levels[0]; level !== undefined && level.from.side > COARSEST_SIDE;) {
    level = { from: halved(level.from), to: halved(level.to) };
    levels.push(level);
  }
  let flow: FlowField | undefined;
  for (const level of levels.reverse()) {
    flow = flow === undefined ? stillField(level.from.side) : doubled(flow);
    for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
      refine(flow, level.from, level.to);
    }
  }
  return flow ?? stillField(from.side);
}

/** `image` with each point read `share` of its vector away. */
export function warped(image: FlowImage, flow: FlowField, share: number): FlowImage {
  const { side } = image;
  const channels = image.channels.map(() => new Float32Array(side * side));
  const last = side - 1;
  for (let row = 0, at = 0; row < side; row += 1) {
    for (let column = 0; column < side; column += 1, at += 1) {
      const x = Math.min(last, Math.max(0, column + share * (flow.x[at] as number)));
      const y = Math.min(last, Math.max(0, row + share * (flow.y[at] as number)));
      const left = Math.floor(x);
      const top = Math.floor(y);
      const across = x - left;
      const down = y - top;
      const topLeft = top * side + left;
      const topRight = left < last ? topLeft + 1 : topLeft;
      const below = top < last ? side : 0;
      for (let channel = 0; channel < channels.length; channel += 1) {
        const source = image.channels[channel] as Float32Array;
        (channels[channel] as Float32Array)[at] =
          (1 - down) *
            ((1 - across) * (source[topLeft] as number) + across * (source[topRight] as number)) +
          down *
            ((1 - across) * (source[topLeft + below] as number) +
              across * (source[topRight + below] as number));
      }
    }
  }
  return { side, channels };
}

/** Moves the vectors of `flow` closer to where the two images match. */
function refine(flow: FlowField, from: FlowImage, to: FlowImage): void {
  const { side } = flow;
  const near = warped(from, flow, -0.5);
  const far = warped(to, flow, 0.5);
  const count = side * side;
  const xx = new Float32Array(count);
  const xy = new Float32Array(count);
  const yy = new Float32Array(count);
  const xt = new Float32Array(count);
  const yt = new Float32Array(count);
  near.channels.forEach((one, channel) => {
    const other = far.channels[channel] as Float32Array;
    for (let row = 0, at = 0; row < side; row += 1) {
      const above = row > 0 ? -side : 0;
      const below = row < side - 1 ? side : 0;
      for (let column = 0; column < side; column += 1, at += 1) {
        const left = column > 0 ? at - 1 : at;
        const right = column < side - 1 ? at + 1 : at;
        const slopeX =
          ((one[right] as number) +
            (other[right] as number) -
            (one[left] as number) -
            (other[left] as number)) /
          4;
        const slopeY =
          ((one[at + below] as number) +
            (other[at + below] as number) -
            (one[at + above] as number) -
            (other[at + above] as number)) /
          4;
        const change = (other[at] as number) - (one[at] as number);
        xx[at] = (xx[at] as number) + slopeX * slopeX;
        xy[at] = (xy[at] as number) + slopeX * slopeY;
        yy[at] = (yy[at] as number) + slopeY * slopeY;
        xt[at] = (xt[at] as number) + slopeX * change;
        yt[at] = (yt[at] as number) + slopeY * change;
      }
    }
  });
  const scratch = new Float32Array(count);
  for (const plane of [xx, xy, yy, xt, yt]) {
    blur(plane, side, WINDOW_RADIUS, scratch);
  }
  for (let at = 0; at < count; at += 1) {
    const a = (xx[at] as number) + DAMPING;
    const b = xy[at] as number;
    const c = (yy[at] as number) + DAMPING;
    const determinant = a * c - b * b;
    const stepX = (b * (yt[at] as number) - c * (xt[at] as number)) / determinant;
    const stepY = (b * (xt[at] as number) - a * (yt[at] as number)) / determinant;
    flow.x[at] = (flow.x[at] as number) + limited(stepX);
    flow.y[at] = (flow.y[at] as number) + limited(stepY);
  }
  blur(flow.x, side, SMOOTHING_RADIUS, scratch);
  blur(flow.y, side, SMOOTHING_RADIUS, scratch);
}

function limited(step: number): number {
  return Math.min(STEP_LIMIT, Math.max(-STEP_LIMIT, step));
}

/** Averages `plane` in place over a square of `2 * radius + 1` pixels, its edges repeated. */
function blur(plane: Float32Array, side: number, radius: number, scratch: Float32Array): void {
  blurLines(plane, scratch, side, radius, 1, side);
  blurLines(scratch, plane, side, radius, side, 1);
}

/** Averages each line of `source`, its pixels `step` apart, and the lines `stride`. */
function blurLines(
  source: Float32Array,
  target: Float32Array,
  side: number,
  radius: number,
  step: number,
  stride: number,
): void {
  const share = 1 / (2 * radius + 1);
  for (let line = 0; line < side; line += 1) {
    const first = line * stride;
    const last = first + (side - 1) * step;
    let sum = (radius + 1) * (source[first] as number);
    for (let ahead = 1; ahead <= radius; ahead += 1) {
      sum += source[Math.min(last, first + ahead * step)] as number;
    }
    for (let at = first; at <= last; at += step) {
      target[at] = sum * share;
      sum +=
        (source[Math.min(last, at + (radius + 1) * step)] as number) -
        (source[Math.max(first, at - radius * step)] as number);
    }
  }
}

function halved({ side, channels }: FlowImage): FlowImage {
  const half = side / 2;
  return {
    side: half,
    channels: channels.map((source) => {
      const target = new Float32Array(half * half);
      for (let row = 0; row < half; row += 1) {
        for (let column = 0; column < half; column += 1) {
          const at = 2 * (row * side + column);
          target[row * half + column] =
            ((source[at] as number) +
              (source[at + 1] as number) +
              (source[at + side] as number) +
              (source[at + side + 1] as number)) /
            4;
        }
      }
      return target;
    }),
  };
}

/** `flow` on a grid twice as fine, its vectors in the pixels of that grid. */
function doubled(flow: FlowField): FlowField {
  const field = stillField(flow.side * 2);
  for (let row = 0, at = 0; row < field.side; row += 1) {
    for (let column = 0; column < field.side; column += 1, at += 1) {
      const from = (row >> 1) * flow.side + (column >> 1);
      field.x[at] = 2 * (flow.x[from] as number);
      field.y[at] = 2 * (flow.y[from] as number);
    }
  }
  return field;
}

function stillField(side: number): FlowField {
  return { side, x: new Float32Array(side * side), y: new Float32Array(side * side) };
}
