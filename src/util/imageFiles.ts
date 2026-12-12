/**
 * Image files as data URLs the browser shows: PNG and JPEG as they are, and TGA and TIFF, which
 * the browser does not decode, read into pixels and stored as PNG.
 */

import { bytesToBase64 } from "./bytes";
import { encodeRgbaPng, PNG_DATA_URL_PREFIX, pngSize, type RgbaImage } from "./png";
import { decodeTga } from "./tga";
import { decodeTiff } from "./tiff";

/** The extensions of the image files {@link convertedImageFile} reads. */
export const DECODED_IMAGE_EXTENSIONS = [".tga", ".tif", ".tiff"];

/** Whether `fileName` names an image file {@link convertedImageFile} reads. */
export function isDecodedImageFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return DECODED_IMAGE_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/**
 * The pixels of the TGA or TIFF file `fileName` holding `bytes`. Throws on a file of another kind
 * or one its decoder does not read.
 */
async function decodeImageFile(
  fileName: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<RgbaImage> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".tga")) {
    return decodeTga(bytes);
  }
  if (lower.endsWith(".tif") || lower.endsWith(".tiff")) {
    return decodeTiff(bytes);
  }
  throw new Error(`decodeImageFile: "${fileName}" is not a TGA or TIFF file`);
}

/** An image file as a data URL the browser decodes, with its size. */
export interface ImageFileData {
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
}

/**
 * The TGA or TIFF file `fileName` holding `bytes` as a PNG data URL. Throws on a file of another
 * kind or one its decoder does not read.
 */
export async function convertedImageFile(
  fileName: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<ImageFileData> {
  const image = await decodeImageFile(fileName, bytes);
  return {
    dataUrl: PNG_DATA_URL_PREFIX + bytesToBase64(await encodeRgbaPng(image)),
    width: image.width,
    height: image.height,
  };
}

/**
 * The PNG, JPEG, TGA or TIFF file `fileName` holding `bytes` as a data URL, or `undefined` for a
 * file of another kind or one that cannot be read.
 */
export async function imageFileData(
  fileName: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<ImageFileData | undefined> {
  if (isDecodedImageFile(fileName)) {
    return convertedImageFile(fileName, bytes).catch(() => undefined);
  }
  const png = pngSize(bytes);
  if (png !== undefined) {
    return { dataUrl: `data:image/png;base64,${bytesToBase64(bytes)}`, ...png };
  }
  const jpeg = jpegSize(bytes);
  if (jpeg !== undefined) {
    return { dataUrl: `data:image/jpeg;base64,${bytesToBase64(bytes)}`, ...jpeg };
  }
  return undefined;
}

/** A JPEG's size from its first start-of-frame segment. */
function jpegSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return undefined;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      return undefined;
    }
    const marker = bytes[offset + 1] ?? 0;
    const length = view.getUint16(offset + 2);
    const isFrame =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      return { width: view.getUint16(offset + 7), height: view.getUint16(offset + 5) };
    }
    offset += 2 + length;
  }
  return undefined;
}
