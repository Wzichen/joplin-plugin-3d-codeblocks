import { Buffer } from 'node:buffer';
import { describe, expect, it, vi } from 'vitest';
import type { JoplinApi, ResourceEntity } from '../src/api';
import { ResourceService } from '../src/main/resourceLoader';

const ID_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const ID_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const ID_C = 'cccccccccccccccccccccccccccccccc';
const ID_D = 'dddddddddddddddddddddddddddddddd';
const ID_E = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

function makeApi(options: {
  resources?: ResourceEntity[];
  files?: Record<string, Buffer>;
  settings?: Record<string, unknown>;
  resourcePath?: boolean;
  pages?: ResourceEntity[][];
} = {}) {
  const resources = options.resources ?? [];
  const files = options.files ?? {};
  const settings = { allowRemote: false, maxModelSizeMb: 80, ...(options.settings ?? {}) };
  const fileReads: string[] = [];
  const pages = options.pages ?? [resources];
  const api = {
    settings: {
      values: vi.fn(async () => ({ ...settings })),
    },
    data: {
      get: vi.fn(async (path: string[], query?: any) => {
        if (path.length === 1 && path[0] === 'resources') {
          const page = Math.max(1, Number(query?.page ?? 1));
          return { items: pages[page - 1] ?? [], has_more: page < pages.length };
        }
        if (path.length === 2 && path[0] === 'resources') {
          const found = resources.find((item) => item.id === path[1]);
          if (!found) throw new Error('not found');
          return { ...found };
        }
        if (path.length === 3 && path[0] === 'resources' && path[2] === 'file') {
          fileReads.push(path[1]);
          const file = files[path[1]];
          if (!file) throw new Error('no file');
          return file;
        }
        throw new Error(`unexpected get ${path.join('/')}`);
      }),
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
      resourcePath: options.resourcePath === false
        ? undefined
        : vi.fn(async (id: string) => `memory://${id}`),
    },
  };
  return {
    api: api as unknown as JoplinApi,
    raw: api,
    fileReads,
  };
}

function makeService(options: Parameters<typeof makeApi>[0] = {}, extra: { fetchImpl?: typeof fetch; now?: () => number } = {}) {
  const mock = makeApi(options);
  const files = options.files ?? {};
  const service = new ResourceService(mock.api, {
    readFileImpl: async (filePath: string) => {
      const id = filePath.replace(/^memory:\/\//, '');
      const file = files[id];
      if (!file) throw new Error('missing file');
      return file;
    },
    fetchImpl: extra.fetchImpl,
    now: extra.now,
  });
  return { service, ...mock };
}

describe('ResourceService model loading', () => {
  it('loads an attached GLB by resource id and caches the base64 payload', async () => {
    const file = Buffer.from('glTF fake binary');
    const { service, raw, fileReads } = makeService({
      resources: [{ id: ID_A, title: 'ribbon.glb', size: file.length, mime: 'model/gltf-binary', updated_time: 1 }],
      files: { [ID_A]: file },
    });

    const first = await service.loadModel(`:/${ID_A}`);
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.data.name).toBe('ribbon.glb');
      expect(first.data.extension).toBe('glb');
      expect(first.data.base64).toBe(file.toString('base64'));
      expect(first.data.size).toBe(file.length);
      expect(first.data.resourceId).toBe(ID_A);
    }

    const second = await service.loadModel(`[ribbon.glb](:/${ID_A})`);
    expect(second.ok).toBe(true);
    expect(fileReads).toEqual([]);
    expect(raw.data.resourcePath).toHaveBeenCalledTimes(1);
  });

  it('resolves a model by attachment title and by relative basename', async () => {
    const file = Buffer.from('solid gem\nendsolid gem\n');
    const { service } = makeService({
      resources: [{ id: ID_B, title: 'models/gem.stl', size: file.length, updated_time: 1 }],
      files: { [ID_B]: file },
    });
    const result = await service.loadModel('gem.stl');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.extension).toBe('stl');
  });

  it('reports missing attachments and unsupported formats clearly', async () => {
    const missing = await makeService().service.loadModel('missing.glb');
    expect(missing).toMatchObject({ ok: false, code: 'RESOURCE_NOT_FOUND' });

    const file = Buffer.from('obj');
    const { service } = makeService({
      resources: [{ id: ID_C, title: 'notes.txt', size: file.length, updated_time: 1 }],
      files: { [ID_C]: file },
    });
    const unsupported = await service.loadModel(`:/${ID_C}`);
    expect(unsupported).toMatchObject({ ok: false, code: 'UNSUPPORTED_FORMAT' });
    expect(!unsupported.ok && unsupported.error).toContain('.obj, .ply or .3mf');
  });

  it('refuses files above the configured limit before reading them', async () => {
    const file = Buffer.alloc(2 * 1024 * 1024);
    const { service, fileReads } = makeService({
      resources: [{ id: ID_A, title: 'big.glb', size: file.length, updated_time: 1 }],
      files: { [ID_A]: file },
      settings: { maxModelSizeMb: 1 },
    });
    const result = await service.loadModel(`:/${ID_A}`);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('TOO_LARGE');
    expect(fileReads).toEqual([]);
  });

  it('warns when several attachments share a title and picks the newest', async () => {
    const oldFile = Buffer.from('old');
    const newFile = Buffer.from('new');
    const { service } = makeService({
      resources: [
        { id: ID_A, title: 'model.glb', size: oldFile.length, updated_time: 10 },
        { id: ID_B, title: 'model.glb', size: newFile.length, updated_time: 20 },
      ],
      files: { [ID_A]: oldFile, [ID_B]: newFile },
    });
    const result = await service.loadModel('model.glb');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.resourceId).toBe(ID_B);
      expect(result.warnings[0]).toContain('Several Joplin attachments');
    }
  });

  it('falls back to the data API file endpoint when resourcePath is unavailable', async () => {
    const file = Buffer.from('fallback data');
    const { service } = makeService({
      resources: [{ id: ID_D, title: 'fallback.glb', size: file.length, updated_time: 1 }],
      files: { [ID_D]: file },
      resourcePath: false,
    });
    const result = await service.loadModel(`:/${ID_D}`);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.base64).toBe(file.toString('base64'));
  });

  it('reads a resource index across multiple pages', async () => {
    const { service } = makeService({
      pages: [
        [{ id: ID_A, title: 'a.glb', updated_time: 1 }],
        [{ id: ID_B, title: 'b.stl', updated_time: 2 }],
      ],
    });
    const list = await service.listModelResources();
    expect(list.map((item) => item.title)).toEqual(['a.glb', 'b.stl']);
  });

  it('decodes the numeric-key Buffer body returned by the Joplin file route', async () => {
    const file = Buffer.from('ApiResponse serialized bytes');
    const numericBody: Record<number, number> = {};
    file.forEach((byte, index) => { numericBody[index] = byte; });
    const { api } = makeApi({
      resources: [{ id: ID_E, title: 'wrapped.glb', size: file.length, updated_time: 1 }],
      resourcePath: false,
    });
    (api.data.get as any) = vi.fn(async (path: string[]) => {
      if (path.length === 3) return { status: null, type: 'attachment', body: numericBody };
      return { ...[{ id: ID_E, title: 'wrapped.glb', size: file.length }][0] };
    });
    const service = new ResourceService(api);
    const result = await service.loadModel(`:/${ID_E}`);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.base64).toBe(file.toString('base64'));
  });

  it('resolves display names and exact raw bytes for export', async () => {
    const file = Buffer.from('original 3d bytes \x00\x01\x02');
    const { service } = makeService({
      resources: [{ id: ID_E, title: 'model.obj', size: file.length, updated_time: 1 }],
      files: { [ID_E]: file },
    });
    expect(await service.resourceDisplayName(ID_E)).toBe('model.obj');
    expect((await service.readResourceBuffer(ID_E)).equals(file)).toBe(true);
  });
});

describe('ResourceService external resources', () => {
  it('loads relative .bin and image resources by title', async () => {
    const bin = Buffer.from('buffer');
    const png = Buffer.from('png');
    const { service } = makeService({
      resources: [
        { id: ID_A, title: 'cube.bin', size: bin.length, updated_time: 1 },
        { id: ID_B, title: 'textures/checker.png', size: png.length, updated_time: 1 },
      ],
      files: { [ID_A]: bin, [ID_B]: png },
    });
    const result = await service.loadResources(['cube.bin', 'textures/checker.png']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.resources).toHaveLength(2);
      expect(result.data.resources[0]).toMatchObject({ uri: 'cube.bin', ok: true, mime: 'application/octet-stream' });
      expect(result.data.resources[1]).toMatchObject({ uri: 'textures/checker.png', ok: true, mime: 'image/png' });
    }
  });

  it('reports missing external files individually and keeps going', async () => {
    const bin = Buffer.from('buffer');
    const { service } = makeService({
      resources: [{ id: ID_A, title: 'cube.bin', size: bin.length, updated_time: 1 }],
      files: { [ID_A]: bin },
    });
    const result = await service.loadResources(['cube.bin', 'missing.png']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.resources[0].ok).toBe(true);
      expect(result.data.resources[1]).toMatchObject({ uri: 'missing.png', ok: false, code: 'RESOURCE_NOT_FOUND' });
    }
  });
});

describe('ResourceService remote resources', () => {
  it('is off by default and can be enabled in settings', async () => {
    const bytes = Buffer.from('glTF remote');
    const fetchImpl = vi.fn(async () => new Response(bytes, {
      status: 200,
      headers: { 'content-type': 'model/gltf-binary', 'content-length': String(bytes.length) },
    })) as unknown as typeof fetch;

    const disabled = makeService({ settings: { allowRemote: false } }, { fetchImpl });
    const refused = await disabled.service.loadModel('https://example.test/remote.glb');
    expect(refused).toMatchObject({ ok: false, code: 'REMOTE_DISABLED' });
    expect(fetchImpl).not.toHaveBeenCalled();

    const enabled = makeService({ settings: { allowRemote: true } }, { fetchImpl });
    const loaded = await enabled.service.loadModel('https://example.test/files/remote.glb?download=1');
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.data.name).toBe('remote.glb');
      expect(loaded.data.extension).toBe('glb');
      expect(loaded.data.base64).toBe(bytes.toString('base64'));
    }
  });

  it('turns HTTP errors and oversized responses into readable failures', async () => {
    const fetchImpl = vi.fn(async () => new Response('no', { status: 404 })) as unknown as typeof fetch;
    const http = makeService({ settings: { allowRemote: true } }, { fetchImpl });
    const failed = await http.service.loadModel('https://example.test/missing.glb');
    expect(failed).toMatchObject({ ok: false, code: 'REMOTE_HTTP' });
    expect(!failed.ok && failed.error).toContain('HTTP 404');

    const huge = Buffer.alloc(2 * 1024 * 1024);
    const hugeFetch = vi.fn(async () => new Response(huge, { status: 200 })) as unknown as typeof fetch;
    const oversized = makeService({ settings: { allowRemote: true, maxModelSizeMb: 1 } }, { fetchImpl: hugeFetch });
    const tooLarge = await oversized.service.loadModel('https://example.test/huge.glb');
    expect(tooLarge).toMatchObject({ ok: false, code: 'TOO_LARGE' });
  });

  it('refuses external URLs in a glTF when remote access is disabled', async () => {
    const { service } = makeService({ settings: { allowRemote: false } });
    const result = await service.loadResources(['https://example.test/tex.png']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.resources[0]).toMatchObject({ ok: false, code: 'REMOTE_DISABLED' });
    }
  });
});
