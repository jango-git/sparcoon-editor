/** A canvas holding straight-alpha RGBA `pixels`, rows from the top. */
export function imageCanvas(
  width: number,
  height: number,
  { buffer, byteOffset, length }: Uint8Array<ArrayBuffer> | Uint8ClampedArray<ArrayBuffer>,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const pixels = new Uint8ClampedArray(buffer, byteOffset, length);
  canvas.getContext("2d")?.putImageData(new ImageData(pixels, width, height), 0, 0);
  return canvas;
}
