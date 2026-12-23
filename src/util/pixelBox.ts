/** A rectangle in pixels from the frame's top left. An empty one has no width. */
export interface PixelBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}
