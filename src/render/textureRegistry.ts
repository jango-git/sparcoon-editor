/**
 * Turns data-URL images into Three textures. Owns their disposal, as the runtime never disposes
 * external textures. `resolve` falls back to a 1x1 transparent texture. A texture is resolved at
 * once and shows its image once it has decoded, which runs in the registry's decodes until then.
 */

import type { ColorSpace, Texture } from "three";
import { DataTexture, NoColorSpace, SRGBColorSpace, TextureLoader } from "three";

import { type TextureAsset, type TextureContent, textureContentOf } from "../model/editorState";
import type { AssetDecodes } from "./assetDecodes";
import { LibraryCache } from "./libraryCache";

export class TextureRegistry {
  private readonly loader = new TextureLoader();
  private readonly cache = new LibraryCache<TextureAsset, Texture>(
    (asset) => this.load(asset),
    (texture) => texture.dispose(),
    (previous, next) =>
      previous.dataUrl !== next.dataUrl || textureContentOf(previous) !== textureContentOf(next),
  );
  private readonly fallback = createTransparentTexture();

  constructor(
    private readonly onLoaded: () => void,
    private readonly decodes: AssetDecodes,
  ) {}

  public sync(assets: readonly TextureAsset[]): void {
    this.cache.sync(assets);
  }

  public resolve(name: string): Texture {
    return this.cache.get(name) ?? this.fallback;
  }

  public destroy(): void {
    this.cache.destroy();
    this.fallback.dispose();
  }

  private load(asset: TextureAsset): Texture {
    const ended = this.decodes.begin();
    const texture = this.loader.load(
      asset.dataUrl,
      () => {
        try {
          this.onLoaded();
        } finally {
          ended();
        }
      },
      undefined,
      () => {
        console.warn(`TextureRegistry: texture "${asset.name}" could not be decoded`);
        ended();
      },
    );
    texture.colorSpace = colorSpaceOf(textureContentOf(asset));
    return texture;
  }
}

/** Color decodes from sRGB to linear on read, data is read as it is. */
function colorSpaceOf(content: TextureContent): ColorSpace {
  return content === "color" ? SRGBColorSpace : NoColorSpace;
}

function createTransparentTexture(): Texture {
  const texture = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
  texture.needsUpdate = true;
  return texture;
}
