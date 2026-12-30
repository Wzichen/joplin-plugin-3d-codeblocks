import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { basename } from '../shared/uri';

export type ModelKind = 'glb' | 'gltf' | 'gltf-inline' | 'stl' | 'obj' | 'ply' | '3mf';

export interface ExternalResourceData {
  uri: string;
  bytes: ArrayBuffer;
  mime: string;
  name?: string;
}

export interface ParsedModel {
  kind: ModelKind;
  root: THREE.Group;
  animations: THREE.AnimationClip[];
  cameras: THREE.Camera[];
  size: THREE.Vector3;
  radius: number;
  triangleCount: number;
  pointCount: number;
  meshCount: number;
  warnings: string[];
}

interface GltfJson {
  asset?: { version?: string };
  extensionsRequired?: string[];
  extensionsUsed?: string[];
  buffers?: Array<{ uri?: string }>;
  images?: Array<{ uri?: string }>;
}

function decodeUtf8(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return new TextDecoder('utf-8').decode(view);
}

function glbJson(buffer: ArrayBuffer): GltfJson {
  if (buffer.byteLength < 20) throw new Error('The GLB file is too short to contain a glTF JSON chunk.');
  const view = new DataView(buffer);
  const magic = view.getUint32(0, true);
  if (magic !== 0x46546c67) throw new Error('The file does not start with the GLB magic header.');
  const version = view.getUint32(4, true);
  if (version !== 2) throw new Error(`Only GLB version 2 is supported (found version ${version}).`);
  const chunkLength = view.getUint32(12, true);
  const chunkType = view.getUint32(16, true);
  if (chunkType !== 0x4e4f534a) throw new Error('The first GLB chunk is not a JSON chunk.');
  if (20 + chunkLength > buffer.byteLength) throw new Error('The GLB JSON chunk is truncated.');
  return JSON.parse(decodeUtf8(new Uint8Array(buffer, 20, chunkLength)).replace(/\0+$/g, '').trim()) as GltfJson;
}

function gltfJsonFromText(text: string): GltfJson {
  const json = JSON.parse(text.replace(/^\uFEFF/, '').trim()) as GltfJson;
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('The glTF root must be a JSON object.');
  return json;
}

function externalUrisFromJson(json: GltfJson): string[] {
  const uris: string[] = [];
  for (const item of [...(json.buffers ?? []), ...(json.images ?? [])]) {
    const uri = typeof item?.uri === 'string' ? item.uri.trim() : '';
    if (!uri || /^(data:|blob:)/i.test(uri)) continue;
    if (!uris.includes(uri)) uris.push(uri);
  }
  return uris;
}

export function isLikelyBinaryStl(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 84) return false;
  const view = new DataView(buffer);
  const triangles = view.getUint32(80, true);
  return triangles > 0 && 84 + triangles * 50 === buffer.byteLength;
}

function decodeText(buffer: ArrayBuffer | string): string {
  if (typeof buffer === 'string') return buffer.replace(/^\uFEFF/, '');
  return decodeUtf8(buffer).replace(/^\uFEFF/, '');
}

function isLikelyObj(text: string): boolean {
  return /^\s*(?:v\s+-?\d|f\s+\d|o\s+\S|g\s+\S|mtllib\s+\S|usemtl\s+\S)/m.test(text);
}

export function resolveModelKind(extension: string, buffer: ArrayBuffer): ModelKind {
  const ext = extension.toLowerCase();
  if (ext === 'glb' || ext === 'gltf' || ext === 'stl' || ext === 'obj' || ext === 'ply' || ext === '3mf') return ext;

  const view = new DataView(buffer);
  if (buffer.byteLength >= 4 && view.getUint32(0, true) === 0x46546c67) return 'glb';
  if (buffer.byteLength >= 4 && view.getUint32(0, true) === 0x04034b50) return '3mf';
  const header = decodeUtf8(new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 128)));
  if (/^ply(?:\r?\n|\s)/i.test(header)) return 'ply';
  const prefix = header.slice(0, 64).trimStart();
  if (prefix.startsWith('{')) return 'gltf';
  if (isLikelyBinaryStl(buffer)) return 'stl';
  if (prefix.toLowerCase().startsWith('solid')) return 'stl';
  if (isLikelyObj(decodeText(buffer))) return 'obj';
  throw new Error('The file type could not be recognised. Supported formats are GLB, glTF, STL, OBJ, PLY and 3MF.');
}

function externalUrisFromObj(text: string): string[] {
  const uris: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^mtllib\s+(.+)$/i);
    if (!match) continue;
    for (const token of match[1].trim().split(/\s+/)) {
      const uri = token.replace(/^["']|["']$/g, '').trim();
      if (uri && !/^(data:|blob:)/i.test(uri) && !uris.includes(uri)) uris.push(uri);
    }
  }
  return uris;
}

function externalUrisFromMtl(text: string): string[] {
  const uris: string[] = [];
  const mapKeys = new Set([
    'map_kd', 'map_ka', 'map_ks', 'map_ns', 'map_d', 'map_bump', 'bump', 'disp', 'refl',
  ]);
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^([a-z0-9_]+)\s+(.+)$/i);
    if (!match || !mapKeys.has(match[1].toLowerCase())) continue;
    const tokens = match[2].trim().split(/\s+/);
    let index = 0;
    while (index < tokens.length) {
      const token = tokens[index];
      if (token.startsWith('-') || /^[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?$/.test(token)) {
        index += 1;
        continue;
      }
      break;
    }
    const uri = (tokens[index] ?? '').replace(/^["']|["']$/g, '').trim();
    if (uri && !/^(data:|blob:)/i.test(uri) && !uris.includes(uri)) uris.push(uri);
  }
  return uris;
}

export function collectExternalUris(kind: ModelKind | 'mtl', data: string | ArrayBuffer): string[] {
  try {
    if (kind === 'gltf-inline') return externalUrisFromJson(gltfJsonFromText(String(data)));
    if (kind === 'gltf') {
      const text = typeof data === 'string' ? data : decodeUtf8(data);
      return externalUrisFromJson(gltfJsonFromText(text));
    }
    if (kind === 'glb') return externalUrisFromJson(glbJson(data as ArrayBuffer));
    if (kind === 'obj') return externalUrisFromObj(decodeText(data));
    if (kind === 'mtl') return externalUrisFromMtl(decodeText(data));
  } catch {
    return [];
  }
  return [];
}

function keysForUri(uri: string): string[] {
  const raw = uri.trim();
  const normalized = raw.replace(/\\/g, '/').replace(/^\.\//, '');
  let decoded = normalized;
  try {
    decoded = decodeURIComponent(normalized);
  } catch {
    // Keep the raw form if it is not valid percent-encoding.
  }
  const keys = [raw, normalized, decoded];
  const base = basename(decoded);
  if (base) keys.push(base);
  return Array.from(new Set(keys));
}

function checkRequiredExtensions(json: GltfJson): void {
  const required = json.extensionsRequired ?? [];
  if (required.includes('KHR_draco_mesh_compression')) {
    throw new Error('This glTF uses Draco compression, which is not supported by this plugin. Re-export it without Draco (Meshopt compression is supported).');
  }
  if (required.includes('KHR_texture_basisu')) {
    throw new Error('This glTF uses KTX2/Basis textures, which are not bundled with this plugin. Convert the textures to PNG, JPEG or WebP.');
  }
}

function buildExternalUrlMaps(external: ExternalResourceData[]): {
  exact: Map<string, string>;
  base: Map<string, string>;
  created: string[];
} {
  const exact = new Map<string, string>();
  const base = new Map<string, string>();
  const created: string[] = [];
  for (const resource of external) {
    const blob = new Blob([resource.bytes], { type: resource.mime || 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    created.push(url);
    const keys = keysForUri(resource.uri);
    for (const key of keys) exact.set(key, url);
    const baseKey = basename(resource.uri.replace(/\\/g, '/').replace(/[?#].*$/, ''));
    if (baseKey) base.set(baseKey, url);
    if (resource.name) {
      const nameBase = basename(resource.name);
      if (nameBase) base.set(nameBase, url);
    }
  }
  return { exact, base, created };
}

export function collectMtlTextureUris(text: string): string[] {
  return externalUrisFromMtl(text);
}

function makeManager(
  external: ExternalResourceData[],
  options: { warnOnMissing?: boolean; warnings?: string[] } = {},
): { manager: THREE.LoadingManager; revoke: () => void; resolveUrl: (uri: string) => string | null } {
  const manager = new THREE.LoadingManager();
  const { exact, base, created } = buildExternalUrlMaps(external);
  const lookup = (rawUri: string): string | null => {
    for (const key of keysForUri(rawUri)) {
      const found = exact.get(key);
      if (found) return found;
    }
    const baseKey = basename(rawUri.replace(/\\/g, '/').replace(/[?#].*$/, ''));
    return base.get(baseKey) ?? null;
  };
  manager.setURLModifier((url) => {
    if (/^(data:|blob:)/i.test(url)) return url;
    const found = lookup(url);
    if (found) return found;
    if (options.warnOnMissing) {
      options.warnings?.push(`Missing external file "${url}". Attach it to Joplin as a resource to display it.`);
      return url;
    }
    throw new Error(`Missing external resource "${url}". Attach the .bin or texture file to Joplin as a resource, or embed it in the model.`);
  });
  return {
    manager,
    resolveUrl: lookup,
    revoke: () => {
      for (const url of created) URL.revokeObjectURL(url);
    },
  };
}

function countGeometry(root: THREE.Object3D): { meshCount: number; triangleCount: number; pointCount: number } {
  let meshCount = 0;
  let triangleCount = 0;
  let pointCount = 0;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!(mesh as any).isMesh) return;
    meshCount += 1;
    const geometry = mesh.geometry as THREE.BufferGeometry | undefined;
    if (!geometry) return;
    const position = geometry.getAttribute('position');
    if (!position) return;
    const count = geometry.index ? geometry.index.count : position.count;
    const instances = (mesh as any).isInstancedMesh ? Math.max(1, Number((mesh as THREE.InstancedMesh).count)) : 1;
    triangleCount += Math.floor(count / 3) * instances;
  });
  root.traverse((object) => {
    const points = object as THREE.Points;
    if (!(points as any).isPoints) return;
    pointCount += points.geometry?.getAttribute('position')?.count ?? 0;
  });
  return { meshCount, triangleCount, pointCount };
}

function finishModel(
  kind: ModelKind,
  root: THREE.Group,
  animations: THREE.AnimationClip[],
  cameras: THREE.Camera[],
  warnings: string[],
): ParsedModel {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) throw new Error('The model contains no geometry that can be displayed.');
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  const radius = sphere.radius;
  if (!Number.isFinite(radius) || radius <= 0) throw new Error('The model geometry has no measurable size.');
  const size = box.getSize(new THREE.Vector3());
  const counts = countGeometry(root);
  if (counts.triangleCount === 0 && counts.pointCount === 0) {
    throw new Error('The model contains no triangles or points.');
  }
  return { kind, root, animations, cameras, size, radius, ...counts, warnings };
}

async function parseGltf(
  kind: 'glb' | 'gltf' | 'gltf-inline',
  data: string | ArrayBuffer,
  external: ExternalResourceData[],
): Promise<ParsedModel> {
  let json: GltfJson;
  try {
    json = kind === 'glb' ? glbJson(data as ArrayBuffer) : gltfJsonFromText(String(data));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`The glTF file could not be read: ${message}`);
  }
  checkRequiredExtensions(json);
  const version = json.asset?.version;
  if (version && !version.startsWith('2.')) {
    throw new Error(`Only glTF 2.x is supported (found version ${version}).`);
  }

  const { manager, revoke } = makeManager(external);
  try {
    const loader = new GLTFLoader(manager);
    loader.setMeshoptDecoder(MeshoptDecoder as any);
    const gltf = await loader.parseAsync(data as any, '');
    const content = gltf.scene ?? gltf.scenes?.[0];
    if (!content) throw new Error('The glTF file does not contain a scene.');

    const root = new THREE.Group();
    root.name = 'tdc-model-root';
    root.add(content);
    root.updateMatrixWorld(true);
    const originalBox = new THREE.Box3().setFromObject(root);
    if (originalBox.isEmpty()) throw new Error('The model contains no geometry that can be displayed.');
    const center = originalBox.getCenter(new THREE.Vector3());
    // The wrapper is at the origin, so shifting the imported scene by the
    // bounding-box centre is valid even when the scene root has its own transform.
    content.position.sub(center);
    root.updateMatrixWorld(true);
    return finishModel(kind, root, gltf.animations ?? [], (gltf.cameras ?? []) as THREE.Camera[], []);
  } finally {
    revoke();
  }
}

function safeStlColor(value: string): string {
  return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value.trim()) ? value.trim() : '#4f7cff';
}

function waitForPendingLoads(manager: THREE.LoadingManager, timeoutMs = 8000): Promise<void> {
  return new Promise((resolve) => {
    let pending = 0;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      manager.itemStart = prevStart;
      manager.itemEnd = prevEnd;
      resolve();
    };
    const timer = setTimeout(finish, timeoutMs);
    const prevStart = manager.itemStart.bind(manager);
    const prevEnd = manager.itemEnd.bind(manager);
    manager.itemStart = (url) => {
      pending += 1;
      prevStart(url);
    };
    manager.itemEnd = (url) => {
      pending = Math.max(0, pending - 1);
      prevEnd(url);
      if (pending === 0) finish();
    };
    queueMicrotask(() => {
      if (pending === 0) finish();
    });
  });
}

async function parseObj(
  text: string,
  external: ExternalResourceData[],
  defaultColor: string,
  warnings: string[],
): Promise<ParsedModel> {
  const { manager, revoke, resolveUrl } = makeManager(external, { warnOnMissing: true, warnings });
  try {
    const mtlRefs = externalUrisFromObj(text);
    const loader = new OBJLoader(manager);
    let hasMaterials = false;

    if (mtlRefs.length > 0) {
      const mtlUrl = mtlRefs.map((uri) => resolveUrl(uri)).find((url) => url !== null);
      if (mtlUrl) {
        const mtlLoader = new MTLLoader(manager);
        // Without an explicit resource path, MTLLoader derives a base from the
        // MTL Blob URL (e.g. "blob:http://origin/"), which breaks relative
        // texture references. A neutral base lets the manager resolve them.
        mtlLoader.setResourcePath('./');
        const materials = await mtlLoader.loadAsync(mtlUrl);
        const wait = waitForPendingLoads(manager);
        materials.preload();
        loader.setMaterials(materials);
        hasMaterials = true;
        await wait;
      } else {
        warnings.push(`Missing material file "${mtlRefs[0]}". Attach the .mtl file as a Joplin resource to see its materials.`);
      }
    }

    let root: THREE.Group;
    try {
      root = loader.parse(text);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`The OBJ file could not be read: ${message}`);
    }
    root.name = 'tdc-model-root';
    if (!hasMaterials) {
      const fallback = new THREE.MeshStandardMaterial({
        color: new THREE.Color(safeStlColor(defaultColor)),
        metalness: 0.08,
        roughness: 0.55,
      });
      root.traverse((object) => {
        if ((object as THREE.Mesh).isMesh) (object as THREE.Mesh).material = fallback;
      });
    }
    return finishModel('obj', root, [], [], warnings);
  } finally {
    revoke();
  }
}

function parsePly(buffer: ArrayBuffer, defaultColor: string): ParsedModel {
  let geometry: THREE.BufferGeometry;
  try {
    geometry = new PLYLoader().parse(buffer);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`The PLY file could not be read: ${message}`);
  }
  const position = geometry.getAttribute('position');
  if (!position || position.count === 0) throw new Error('The PLY file contains no vertices.');
  const hasFaces = !!geometry.index && geometry.index.count >= 3;
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  const vertexColors = !!geometry.getAttribute('color');
  const root = new THREE.Group();
  root.name = 'tdc-model-root';

  if (hasFaces) {
    const material = new THREE.MeshStandardMaterial({
      color: vertexColors ? 0xffffff : new THREE.Color(safeStlColor(defaultColor)),
      vertexColors,
      metalness: 0.05,
      roughness: 0.58,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'PLY mesh';
    root.add(mesh);
  } else {
    let maxAbs = 1;
    for (let i = 0; i < position.count; i += 1) {
      maxAbs = Math.max(maxAbs, Math.abs(position.getX(i)), Math.abs(position.getY(i)), Math.abs(position.getZ(i)));
    }
    const material = new THREE.PointsMaterial({
      color: vertexColors ? 0xffffff : new THREE.Color(safeStlColor(defaultColor)),
      vertexColors,
      size: Math.max(maxAbs * 0.012, 0.002),
      sizeAttenuation: true,
    });
    const points = new THREE.Points(geometry, material);
    points.name = 'PLY point cloud';
    root.add(points);
  }
  return finishModel('ply', root, [], [], []);
}

function parse3mf(buffer: ArrayBuffer, external: ExternalResourceData[], warnings: string[]): ParsedModel {
  const { manager, revoke } = makeManager(external, { warnOnMissing: true, warnings });
  try {
    let group: THREE.Group;
    try {
      group = new ThreeMFLoader(manager).parse(buffer);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`The 3MF file could not be read: ${message}`);
    }
    group.name = 'tdc-model-root';
    return finishModel('3mf', group, [], [], warnings);
  } finally {
    revoke();
  }
}

function parseStl(buffer: ArrayBuffer, stlColor: string): ParsedModel {
  const loader = new STLLoader();
  let geometry: THREE.BufferGeometry;
  try {
    geometry = loader.parse(buffer);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`The STL file could not be read: ${message}`);
  }
  const position = geometry.getAttribute('position');
  if (!position || position.count < 3) throw new Error('The STL file contains no triangles.');
  if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
  geometry.center();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(safeStlColor(stlColor)),
    metalness: 0.08,
    roughness: 0.52,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'STL mesh';
  const root = new THREE.Group();
  root.name = 'tdc-model-root';
  root.add(mesh);
  return finishModel('stl', root, [], [], []);
}

export async function parseModelFile(
  file: { name: string; extension: string; buffer: ArrayBuffer },
  external: ExternalResourceData[],
  stlColor: string,
): Promise<ParsedModel> {
  const kind = resolveModelKind(file.extension, file.buffer);
  if (kind === 'stl') return parseStl(file.buffer, stlColor);
  if (kind === 'glb') return parseGltf('glb', file.buffer, external);
  if (kind === 'gltf') return parseGltf('gltf', decodeUtf8(file.buffer), external);
  if (kind === 'obj') return parseObj(decodeUtf8(file.buffer), external, stlColor, []);
  if (kind === 'ply') return parsePly(file.buffer, stlColor);
  return parse3mf(file.buffer, external, []);
}

export async function parseInlineGltf(
  jsonText: string,
  external: ExternalResourceData[],
): Promise<ParsedModel> {
  return parseGltf('gltf-inline', jsonText, external);
}

export function friendlyLoadError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/No DRACOLoader instance provided|KHR_draco_mesh_compression/i.test(message)) {
    return 'This glTF uses Draco compression, which is not supported by this plugin. Re-export it without Draco (Meshopt compression is supported).';
  }
  if (/setKTX2Loader must be called|KHR_texture_basisu/i.test(message)) {
    return 'This glTF uses KTX2/Basis textures, which are not bundled with this plugin. Convert the textures to PNG, JPEG or WebP.';
  }
  if (/Missing external resource/i.test(message)) return message;
  if (/Unexpected token|JSON/i.test(message) && /glTF|JSON/i.test(message)) {
    return `The glTF data is not valid JSON: ${message}`;
  }
  return message || 'The model could not be loaded.';
}

export function disposeObject3D(root: THREE.Object3D | null | undefined): void {
  if (!root) return;
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    const material = (mesh as any).material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(material)) material.forEach((item) => materials.add(item));
    else if (material) materials.add(material);
  });

  const textures = new Set<THREE.Texture>();
  for (const material of materials) {
    for (const value of Object.values(material as unknown as Record<string, unknown>)) {
      if (value && typeof value === 'object' && (value as THREE.Texture).isTexture) {
        textures.add(value as THREE.Texture);
      }
    }
    material.dispose();
  }
  for (const texture of textures) texture.dispose();
  for (const geometry of geometries) geometry.dispose();
}
