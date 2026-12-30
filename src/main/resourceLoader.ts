import { Buffer } from 'node:buffer';
import fs from 'node:fs/promises';
import type { JoplinApi, ResourceEntity } from '../api';
import {
  basename,
  extensionOf,
  isHttpUrl,
  isModelExtension,
  mimeForName,
  parseResourceReference,
  uriTitleCandidates,
} from '../shared/uri';

export interface ResourceLoaderSettings {
  allowRemote: boolean;
  maxModelSizeMb: number;
}

export interface LoadedModelData {
  name: string;
  base64: string;
  size: number;
  extension: string;
  mime: string;
  resourceId?: string;
}

export interface LoadModelSuccess {
  ok: true;
  data: LoadedModelData;
  warnings: string[];
}

export interface LoadFailure {
  ok: false;
  code: string;
  error: string;
}

export type LoadModelResult = LoadModelSuccess | LoadFailure;

export interface LoadedResourceItem {
  uri: string;
  ok: boolean;
  base64?: string;
  name?: string;
  mime?: string;
  size?: number;
  error?: string;
  code?: string;
}

export interface LoadResourcesSuccess {
  ok: true;
  data: { resources: LoadedResourceItem[] };
  warnings: string[];
}

export type LoadResourcesResult = LoadResourcesSuccess | LoadFailure;

export class ModelLoadError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'ModelLoadError';
    this.code = code;
  }
}

interface ResourceIndexEntry {
  at: number;
  items: ResourceEntity[];
}

interface CacheEntry {
  base64: string;
  size: number;
}

const RESOURCE_FIELDS = ['id', 'title', 'mime', 'file_extension', 'size', 'updated_time'];
const RESOURCE_INDEX_TTL_MS = 2500;
const MODEL_CACHE_BUDGET = 96 * 1024 * 1024;
const REMOTE_TIMEOUT_MS = 30000;
const MAX_EXTERNAL_RESOURCES = 64;

function toFailure(error: unknown): LoadFailure {
  if (error instanceof ModelLoadError) {
    return { ok: false, code: error.code, error: error.message };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { ok: false, code: 'LOAD_FAILED', error: message || 'The model could not be loaded.' };
}

function safeRemoteName(url: URL): string {
  let pathname = url.pathname;
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    // Keep the raw path when it is not valid percent-encoding.
  }
  return basename(pathname) || 'remote-model';
}

function extensionFromContentType(contentType: string): string {
  const normalized = contentType.split(';')[0].trim().toLowerCase();
  if (normalized === 'model/gltf-binary') return 'glb';
  if (normalized === 'model/gltf+json' || normalized === 'application/json') return 'gltf';
  if (normalized === 'model/stl') return 'stl';
  if (normalized === 'model/3mf') return '3mf';
  if (normalized.includes('ply')) return 'ply';
  return '';
}

/**
 * Main-process side of the viewer bridge. It resolves Joplin resources,
 * enforces the size/remote-access settings, and hands base64 data to the
 * sandboxed note viewer through webviewApi messages.
 */
export class ResourceService {
  private readonly api: JoplinApi;
  private readonly fetchImpl: typeof fetch;
  private readonly readFileImpl: (filePath: string) => Promise<Buffer>;
  private readonly now: () => number;
  private resourceIndex: ResourceIndexEntry | null = null;
  private readonly modelCache = new Map<string, CacheEntry>();
  private cacheChars = 0;

  constructor(
    api: JoplinApi,
    options: {
      fetchImpl?: typeof fetch;
      readFileImpl?: (filePath: string) => Promise<Buffer>;
      now?: () => number;
    } = {},
  ) {
    this.api = api;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.readFileImpl = options.readFileImpl ?? ((filePath) => fs.readFile(filePath));
    this.now = options.now ?? (() => Date.now());
  }

  public async getSettings(): Promise<ResourceLoaderSettings> {
    const values = await this.api.settings.values(['allowRemote', 'maxModelSizeMb']);
    const maxMb = Number(values.maxModelSizeMb);
    return {
      allowRemote: values.allowRemote === true,
      maxModelSizeMb: Number.isFinite(maxMb) ? Math.min(512, Math.max(1, Math.round(maxMb))) : 80,
    };
  }

  public invalidateResourceIndex(): void {
    this.resourceIndex = null;
  }

  public async listModelResources(): Promise<ResourceEntity[]> {
    const resources = await this.getResourceIndex(true);
    return resources
      .filter((resource) => {
        const extension = extensionOf(String(resource.title ?? '')) || String(resource.file_extension ?? '').toLowerCase();
        return isModelExtension(extension);
      })
      .sort((a, b) => String(a.title ?? '').localeCompare(String(b.title ?? '')));
  }

  public async loadModel(src: string): Promise<LoadModelResult> {
    try {
      const settings = await this.getSettings();
      const reference = String(src ?? '').trim();
      if (!reference) {
        throw new ModelLoadError('INVALID_SRC', 'No model reference was provided.');
      }

      const resourceId = parseResourceReference(reference);
      if (resourceId) {
        return await this.loadRootResource(resourceId, settings);
      }

      if (isHttpUrl(reference)) {
        if (!settings.allowRemote) {
          throw new ModelLoadError(
            'REMOTE_DISABLED',
            'Remote model URLs are disabled. Enable "Allow external resources" in the 3D Codeblocks plugin settings, or attach the model to Joplin instead.',
          );
        }
        const loaded = await this.fetchRemoteModel(reference, settings);
        return { ok: true, data: loaded, warnings: [] };
      }

      const match = await this.findResourceByTitle(reference);
      if (!match.resource) {
        throw new ModelLoadError(
          'RESOURCE_NOT_FOUND',
          `No Joplin attachment matches "${reference}". Attach the model to a note and use its resource link (:/id), or use the exact attachment title.`,
        );
      }
      return await this.loadRootResource(match.resource.id, settings, match.warning);
    } catch (error) {
      return toFailure(error);
    }
  }

  /** Read raw bytes of any Joplin resource (used when exporting the original file). */
  public async readResourceBuffer(resourceId: string): Promise<Buffer> {
    return this.readResourceBufferInternal(resourceId);
  }

  /** Resolve the display filename of a resource without reading its bytes. */
  public async resourceDisplayName(resourceId: string): Promise<string> {
    const meta = await this.api.data.get(['resources', resourceId], { fields: RESOURCE_FIELDS });
    if (!meta || !meta.id) throw new Error(`No such resource: ${resourceId}`);
    const title = String(meta.title ?? '');
    const extension = extensionOf(title) || String(meta.file_extension ?? '').toLowerCase();
    return extensionOf(title) ? title : (extension ? `${title || resourceId}.${extension}` : (title || resourceId));
  }

  public async loadResources(uris: string[]): Promise<LoadResourcesResult> {
    try {
      const settings = await this.getSettings();
      const unique = Array.from(new Set((Array.isArray(uris) ? uris : []).map((uri) => String(uri ?? '').trim()).filter(Boolean)));
      if (unique.length > MAX_EXTERNAL_RESOURCES) {
        throw new ModelLoadError('TOO_MANY_RESOURCES', `A glTF file can reference at most ${MAX_EXTERNAL_RESOURCES} external resources in this viewer.`);
      }

      const resources: LoadedResourceItem[] = [];
      for (const uri of unique) {
        try {
          const loaded = await this.loadExternalResource(uri, settings);
          resources.push({ uri, ok: true, ...loaded });
        } catch (error) {
          const failure = toFailure(error);
          resources.push({ uri, ok: false, code: failure.code, error: failure.error });
        }
      }
      return { ok: true, data: { resources }, warnings: [] };
    } catch (error) {
      return toFailure(error);
    }
  }

  private async loadRootResource(resourceId: string, settings: ResourceLoaderSettings, inheritedWarning?: string): Promise<LoadModelSuccess> {
    const { data, meta } = await this.readResource(resourceId, settings, true);
    const warnings: string[] = [];
    if (inheritedWarning) warnings.push(inheritedWarning);
    return { ok: true, data, warnings };
  }

  private async loadExternalResource(uri: string, settings: ResourceLoaderSettings): Promise<Omit<LoadedResourceItem, 'uri' | 'ok'>> {
    if (/^(data|blob):/i.test(uri)) {
      throw new ModelLoadError('INLINE_RESOURCE', 'Inline data and blob resources are handled inside the viewer.');
    }
    if (isHttpUrl(uri)) {
      if (!settings.allowRemote) {
        throw new ModelLoadError(
          'REMOTE_DISABLED',
          `External resource "${uri}" is a web address. Enable "Allow external resources" in the plugin settings to load it.`,
        );
      }
      return await this.fetchRemoteBuffer(uri, settings, false);
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(uri) && !/^[a-z]:[\\/]/i.test(uri)) {
      throw new ModelLoadError('UNSUPPORTED_URI', `Unsupported external resource address "${uri}".`);
    }

    const resourceId = parseResourceReference(uri);
    if (resourceId) {
      const { data } = await this.readResource(resourceId, settings, false);
      return { base64: data.base64, name: data.name, mime: data.mime, size: data.size };
    }

    const match = await this.findResourceByTitle(uri);
    if (!match.resource) {
      throw new ModelLoadError(
        'RESOURCE_NOT_FOUND',
        `Missing external resource "${uri}". Attach the .bin or texture file to Joplin as a resource, or embed it in the model.`,
      );
    }
    const { data } = await this.readResource(match.resource.id, settings, false);
    return { base64: data.base64, name: data.name, mime: data.mime, size: data.size };
  }

  private async fetchRemoteModel(url: string, settings: ResourceLoaderSettings): Promise<LoadedModelData> {
    const loaded = await this.fetchRemoteBuffer(url, settings, true);
    return {
      name: loaded.name,
      base64: loaded.base64,
      size: loaded.size,
      extension: extensionOf(loaded.name),
      mime: loaded.mime,
    };
  }

  private async fetchRemoteBuffer(
    url: string,
    settings: ResourceLoaderSettings,
    requireModel: boolean,
  ): Promise<{ base64: string; name: string; mime: string; size: number }> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new ModelLoadError('INVALID_URL', `Invalid remote URL "${url}".`);
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new ModelLoadError('UNSUPPORTED_URI', 'Only http(s) URLs can be loaded as remote resources.');
    }

    const maxBytes = settings.maxModelSizeMb * 1024 * 1024;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REMOTE_TIMEOUT_MS);
    let response: Response;
    try {
      response = await this.fetchImpl(parsed.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': 'Joplin-3D-Codeblocks/1.0' },
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      if (name === 'AbortError') {
        throw new ModelLoadError('REMOTE_TIMEOUT', `The remote server did not respond within ${REMOTE_TIMEOUT_MS / 1000} seconds.`);
      }
      throw new ModelLoadError('REMOTE_FETCH_FAILED', `Could not download "${url}". Check the address and your network connection.`);
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      throw new ModelLoadError('REMOTE_HTTP', `The remote server returned HTTP ${response.status} for "${url}".`);
    }
    const lengthHeader = response.headers.get('content-length');
    if (lengthHeader && Number(lengthHeader) > maxBytes) {
      throw new ModelLoadError(
        'TOO_LARGE',
        `The remote file is larger than the ${settings.maxModelSizeMb} MB limit. Increase "Maximum model size" in the plugin settings if needed.`,
      );
    }

    let buffer: Buffer;
    try {
      buffer = Buffer.from(await response.arrayBuffer());
    } catch {
      throw new ModelLoadError('REMOTE_FETCH_FAILED', `The download of "${url}" was interrupted.`);
    }
    if (buffer.length > maxBytes) {
      throw new ModelLoadError(
        'TOO_LARGE',
        `The remote file is larger than the ${settings.maxModelSizeMb} MB limit. Increase "Maximum model size" in the plugin settings if needed.`,
      );
    }

    const contentType = response.headers.get('content-type') ?? '';
    let name = safeRemoteName(parsed);
    let extension = extensionOf(name);
    if (!extension) {
      extension = extensionFromContentType(contentType);
      if (extension) name = `${name}.${extension}`;
    }
    if (requireModel && !isModelExtension(extension)) {
      throw new ModelLoadError('UNSUPPORTED_FORMAT', `Unsupported remote model type "${extension || 'unknown'}". Supported formats: GLB, glTF and STL.`);
    }
    return {
      base64: buffer.toString('base64'),
      name,
      mime: contentType.split(';')[0].trim() || mimeForName(name),
      size: buffer.length,
    };
  }

  private async readResource(resourceId: string, settings: ResourceLoaderSettings, requireModel: boolean): Promise<{
    data: LoadedModelData;
    meta: ResourceEntity;
  }> {
    const id = resourceId.toLowerCase();
    let meta: ResourceEntity;
    try {
      meta = await this.api.data.get(['resources', id], { fields: RESOURCE_FIELDS });
    } catch {
      throw new ModelLoadError('RESOURCE_NOT_FOUND', `The Joplin attachment (:/${id}) could not be found. It may have been deleted.`);
    }
    if (!meta || meta.id !== id) {
      throw new ModelLoadError('RESOURCE_NOT_FOUND', `The Joplin attachment (:/${id}) could not be found.`);
    }

    const maxBytes = settings.maxModelSizeMb * 1024 * 1024;
    if (Number(meta.size) > maxBytes) {
      throw new ModelLoadError(
        'TOO_LARGE',
        `"${meta.title || 'The attachment'}" is ${(Number(meta.size) / (1024 * 1024)).toFixed(1)} MB, above the ${settings.maxModelSizeMb} MB limit. Increase "Maximum model size" in the plugin settings if needed.`,
      );
    }

    const title = String(meta.title ?? '');
    const fileExtension = String(meta.file_extension ?? '').toLowerCase();
    const extension = (extensionOf(title) || fileExtension || '').toLowerCase();
    if (requireModel && !isModelExtension(extension)) {
      throw new ModelLoadError(
        'UNSUPPORTED_FORMAT',
        `"${title || id}" is not a supported model. Use a .glb, .gltf, .stl, .obj, .ply or .3mf attachment.`,
      );
    }
    const name = extensionOf(title) ? title : (extension ? `${title || id}.${extension}` : (title || id));

    const cached = this.modelCache.get(id);
    if (cached) {
      // Refresh LRU order.
      this.modelCache.delete(id);
      this.modelCache.set(id, cached);
      return {
        data: { name, base64: cached.base64, size: cached.size, extension, mime: meta.mime || mimeForName(name), resourceId: id },
        meta,
      };
    }

    let buffer: Buffer;
    try {
        buffer = await this.readResourceBufferInternal(id);
    } catch (error) {
      console.error(`[3D Codeblocks] Could not read resource ${id}:`, error);
      throw new ModelLoadError('RESOURCE_READ_FAILED', `The attachment "${title || id}" could not be read. It may still be downloading or may be corrupted.`);
    }
    if (buffer.length > maxBytes) {
      throw new ModelLoadError(
        'TOO_LARGE',
        `"${title || 'The attachment'}" is ${(buffer.length / (1024 * 1024)).toFixed(1)} MB, above the ${settings.maxModelSizeMb} MB limit. Increase "Maximum model size" in the plugin settings if needed.`,
      );
    }

    const base64 = buffer.toString('base64');
    this.cachePut(id, base64, buffer.length);
    return {
      data: { name, base64, size: buffer.length, extension, mime: meta.mime || mimeForName(name), resourceId: id },
      meta,
    };
  }

  private async readResourceBufferInternal(resourceId: string): Promise<Buffer> {
    if (typeof this.api.data.resourcePath === 'function') {
      try {
        const filePath = await this.api.data.resourcePath(resourceId);
        if (filePath) return await this.readFileImpl(filePath);
      } catch (error) {
        console.warn(`[3D Codeblocks] resourcePath failed for ${resourceId}; falling back to the data API.`, error);
      }
    }

    const result = await this.api.data.get(['resources', resourceId, 'file'], { encoding: 'base64' });
    if (typeof result === 'string') return Buffer.from(result, 'base64');
    if (result instanceof ArrayBuffer) return Buffer.from(result);
    if (Buffer.isBuffer(result)) return result;
    if (result instanceof Uint8Array) return Buffer.from(result);
    if (result && typeof result === 'object') {
      if (typeof result.base64 === 'string') return Buffer.from(result.base64, 'base64');
      if (result.data instanceof Uint8Array) return Buffer.from(result.data);
      if (Array.isArray(result.data)) return Buffer.from(result.data);
      if (result.type === 'Buffer' && Array.isArray(result.data)) return Buffer.from(result.data);
      // Joplin's /resources/:id/file route returns an ApiResponse object. When
      // it crosses the plugin sandbox boundary, its Buffer `body` is
      // serialised as a plain object with numeric keys.
      const fromBody = this.bufferFromUnknown((result as Record<string, unknown>).body);
      if (fromBody) return fromBody;
    }
    throw new Error('The Joplin data API returned no file data.');
  }

  private bufferFromUnknown(value: unknown): Buffer | null {
    if (value === null || value === undefined) return null;
    if (Buffer.isBuffer(value)) return value;
    if (value instanceof ArrayBuffer) return Buffer.from(value);
    if (value instanceof Uint8Array) return Buffer.from(value);
    if (Array.isArray(value)) return Buffer.from(value);
    if (typeof value === 'object') {
      const keys = Object.keys(value).filter((key) => /^\d+$/.test(key)).sort((a, b) => Number(a) - Number(b));
      if (keys.length > 0) {
        const record = value as Record<string, unknown>;
        return Buffer.from(keys.map((key) => Number(record[key])));
      }
    }
    return null;
  }

  private cachePut(id: string, base64: string, size: number): void {
    const chars = base64.length;
    if (chars > MODEL_CACHE_BUDGET) return;
    while (this.cacheChars + chars > MODEL_CACHE_BUDGET && this.modelCache.size > 0) {
      const oldestKey = this.modelCache.keys().next().value as string | undefined;
      if (!oldestKey) break;
      const oldest = this.modelCache.get(oldestKey);
      this.modelCache.delete(oldestKey);
      this.cacheChars -= oldest?.base64.length ?? 0;
    }
    this.modelCache.set(id, { base64, size });
    this.cacheChars += chars;
  }

  private async getResourceIndex(force = false): Promise<ResourceEntity[]> {
    if (!force && this.resourceIndex && this.now() - this.resourceIndex.at < RESOURCE_INDEX_TTL_MS) {
      return this.resourceIndex.items;
    }
    const items: ResourceEntity[] = [];
    let page = 1;
    let hasMore = true;
    while (hasMore && page <= 200) {
      const response = await this.api.data.get(['resources'], {
        fields: RESOURCE_FIELDS,
        limit: 100,
        page,
      });
      const batch: ResourceEntity[] = Array.isArray(response?.items) ? response.items : [];
      items.push(...batch);
      hasMore = response?.has_more === true && batch.length > 0;
      page += 1;
    }
    this.resourceIndex = { at: this.now(), items };
    return items;
  }

  private async findResourceByTitle(query: string): Promise<{ resource: ResourceEntity | null; warning?: string }> {
    const candidates = uriTitleCandidates(query);
    if (candidates.length === 0) return { resource: null };
    const resources = await this.getResourceIndex();
    const sorted = [...resources].sort((a, b) => Number(b.updated_time ?? 0) - Number(a.updated_time ?? 0));

    let matches: ResourceEntity[] = [];
    for (const candidate of candidates) {
      matches = sorted.filter((resource) => String(resource.title ?? '') === candidate);
      if (matches.length > 0) break;
    }
    if (matches.length === 0) {
      const lowerCandidates = candidates.map((candidate) => candidate.toLowerCase());
      for (const candidate of lowerCandidates) {
        matches = sorted.filter((resource) => String(resource.title ?? '').toLowerCase() === candidate);
        if (matches.length > 0) break;
      }
    }
    if (matches.length === 0) {
      const baseCandidates = candidates.map((candidate) => basename(candidate).toLowerCase());
      matches = sorted.filter((resource) => baseCandidates.includes(basename(String(resource.title ?? '')).toLowerCase()));
    }
    if (matches.length === 0) return { resource: null };

    const resource = matches[0];
    const warning = matches.length > 1
      ? `Several Joplin attachments are named "${resource.title}". Using the most recently updated one (:/${resource.id}). Use a resource link (:/id) to choose a specific attachment.`
      : undefined;
    return { resource, warning };
  }
}
