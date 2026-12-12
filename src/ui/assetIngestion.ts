/**
 * Reads dropped or picked files and routes each to its library (image, HDRI or mesh). Scene files
 * come in through {@link ingestSceneFiles}.
 */

import { Mesh } from "three";

import { uniqueAssetName } from "../domain/assetNames";
import {
  addEnvironmentAsset,
  addMeshAsset,
  addSceneAsset,
  addTextureAsset,
} from "../model/commands";
import { BUILT_IN_SCENE_NAMES } from "../model/editorState";
import {
  selectEnvironmentAssets,
  selectMeshAssets,
  selectSceneAssets,
  selectTextureAssets,
} from "../model/selectors";
import type { Store } from "../model/store";
import { geometryPayloadBytes } from "../persistence/payloadCodec";
import { createGltfLoader } from "../render/gltfLoader";
import { bakeMeshArrays } from "../render/meshGeometryBaking";
import { convertedImageFile, type ImageFileData, isDecodedImageFile } from "../util/imageFiles";

/** A file routed to the HDRI library by extension, and to the mesh library likewise. */
export const HDRI_EXTENSIONS = [".hdr"];
export const MESH_EXTENSIONS = [".glb", ".gltf"];
/** A scene is one self-contained file: a GLB, or a glTF with its buffers and images embedded. */
export const SCENE_EXTENSIONS = MESH_EXTENSIONS;

/**
 * Reads dropped/picked files and routes each to its library. Extension wins over MIME: some browsers
 * report `.hdr` as `image/*`, but it is not an `<img>`-decodable raster, so it must reach the HDRI
 * library, not the texture one. Only genuine rasters fall through to the image branch.
 */
export async function ingestFiles(files: FileList | undefined, store: Store): Promise<void> {
  if (files === undefined) {
    return;
  }
  for (const file of Array.from(files)) {
    try {
      if (hasExtension(file.name, HDRI_EXTENSIONS)) {
        await ingestEnvironment(file, store);
      } else if (hasExtension(file.name, MESH_EXTENSIONS)) {
        await ingestMesh(file, store);
      } else if (isDecodedImageFile(file.name)) {
        addImage(file.name, await decodeImage(file), store);
      } else if (file.type.startsWith("image/")) {
        addImage(file.name, await loadImage(file), store);
      }
    } catch (error) {
      console.warn(`Failed to load asset "${file.name}"`, error);
    }
  }
}

/** Adds each GLB or glTF of `files` that parses to the scene library, its bytes as they are. */
export async function ingestSceneFiles(files: FileList | undefined, store: Store): Promise<void> {
  if (files === undefined) {
    return;
  }
  for (const file of Array.from(files)) {
    if (!hasExtension(file.name, SCENE_EXTENSIONS)) {
      continue;
    }
    try {
      const buffer = await file.arrayBuffer();
      await createGltfLoader().parseAsync(buffer, "");
      const bytes = new Uint8Array(buffer);
      const existing = [
        ...BUILT_IN_SCENE_NAMES,
        ...selectSceneAssets(store).map((asset) => asset.name),
      ];
      const name = uniqueAssetName(file.name, existing);
      addSceneAsset(store, { name, label: file.name, bytes, byteSize: file.size });
    } catch (error) {
      console.warn(`Failed to load scene "${file.name}"`, error);
    }
  }
}

function addImage(fileName: string, image: ImageFileData, store: Store): void {
  const existing = selectTextureAssets(store).map((asset) => asset.name);
  addTextureAsset(store, {
    name: uniqueAssetName(fileName, existing),
    label: fileName,
    dataUrl: image.dataUrl,
    width: image.width,
    height: image.height,
  });
}

async function ingestEnvironment(file: File, store: Store): Promise<void> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const existing = selectEnvironmentAssets(store).map((asset) => asset.name);
  const name = uniqueAssetName(file.name, existing);
  addEnvironmentAsset(store, { name, label: file.name, bytes, byteSize: file.size });
}

/**
 * Parses a GLB/GLTF and adds each mesh as its own mesh asset, a skinned one with its skin
 * and the file's clips of its bones. Named from the mesh or node name, else `<file name> #<N>`. A
 * name collision drops only that mesh.
 */
async function ingestMesh(file: File, store: Store): Promise<void> {
  const gltf = await createGltfLoader().parseAsync(await file.arrayBuffer(), "");
  gltf.scene.updateMatrixWorld(true);
  const meshes: Mesh[] = [];
  gltf.scene.traverse((object) => {
    if (object instanceof Mesh) {
      meshes.push(object);
    }
  });

  const taken = new Set(selectMeshAssets(store).map((asset) => asset.name));
  meshes.forEach((mesh, index) => {
    const candidate = mesh.name.trim() !== "" ? mesh.name.trim() : "";
    const name =
      candidate !== "" && !taken.has(candidate) ? candidate : `${file.name} #${String(index + 1)}`;
    if (taken.has(name)) {
      console.warn(`Skipped mesh "${name}" from "${file.name}": name already taken`);
      return;
    }
    taken.add(name);
    const geometry = bakeMeshArrays(mesh, gltf.animations);
    addMeshAsset(store, { name, label: name, geometry, byteSize: geometryPayloadBytes(geometry) });
  });
}

function hasExtension(fileName: string, extensions: readonly string[]): boolean {
  const lower = fileName.toLowerCase();
  return extensions.some((extension) => lower.endsWith(extension));
}

/** Reads a file to a base64 data URL. */
function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = (): void => reject(reader.error ?? new Error("read failed"));
    reader.onload = (): void => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

/** A TGA or TIFF file as a PNG image. */
async function decodeImage(file: File): Promise<ImageFileData> {
  return convertedImageFile(file.name, new Uint8Array(await file.arrayBuffer()));
}

/** Reads a file to a base64 data URL and decodes its intrinsic dimensions. */
async function loadImage(file: File): Promise<ImageFileData> {
  const dataUrl = await readDataUrl(file);
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onerror = (): void => reject(new Error("decode failed"));
    image.onload = (): void =>
      resolve({ dataUrl, width: image.naturalWidth, height: image.naturalHeight });
    image.src = dataUrl;
  });
}
