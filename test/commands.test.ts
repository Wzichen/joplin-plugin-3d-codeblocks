import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { JoplinApi } from '../src/api';
import { extractDialogFields, registerCommands } from '../src/main/commands';
import type { ResourceService } from '../src/main/resourceLoader';

function makeCommandApi(overrides: Record<string, any> = {}) {
  const commands = new Map<string, (...args: any[]) => Promise<any>>();
  const api = {
    commands: {
      register: vi.fn(async (command: { name: string; execute: (...args: any[]) => Promise<any> }) => {
        commands.set(command.name, command.execute);
      }),
      execute: vi.fn(async () => undefined),
    },
    workspace: {
      selectedNoteIds: vi.fn(async () => ['note-1']),
    },
    settings: {
      values: vi.fn(async () => ({ defaultHeight: 400, defaultView: 'iso' })),
    },
    views: {
      dialogs: {
        create: vi.fn(async () => 'dialog-handle'),
        setHtml: vi.fn(async () => ''),
        setButtons: vi.fn(async () => []),
        setFitToContent: vi.fn(async () => true),
        open: vi.fn(async () => ({ id: 'cancel' })),
        showMessageBox: vi.fn(async () => 0),
        showOpenDialog: vi.fn(async () => null),
        showToast: vi.fn(async () => undefined),
      },
    },
    data: {
      post: vi.fn(async () => ({ id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })),
    },
    ...overrides,
  };
  const service = {
    listModelResources: vi.fn(async () => [
      { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', title: 'robot.glb', size: 1024 },
    ]),
    getSettings: vi.fn(async () => ({ allowRemote: false, maxModelSizeMb: 80 })),
    invalidateResourceIndex: vi.fn(),
    resourceDisplayName: vi.fn(async (id: string) => `${id}.glb`),
    readResourceBuffer: vi.fn(async () => Buffer.from('original glb bytes')),
  };
  return { api: api as unknown as JoplinApi, raw: api, service: service as unknown as ResourceService, commands };
}

describe('extractDialogFields', () => {
  it('handles named groups, legacy "null" keys and flat data', () => {
    expect(extractDialogFields({ insertModel: { title: 'A' } })).toEqual({ title: 'A' });
    expect(extractDialogFields({ null: { title: 'B' } })).toEqual({ title: 'B' });
    expect(extractDialogFields({ form0: { title: 'C' } })).toEqual({ title: 'C' });
    expect(extractDialogFields({ title: 'D', height: '400' })).toEqual({ title: 'D', height: '400' });
    expect(extractDialogFields(undefined)).toEqual({});
  });
});

describe('plugin commands', () => {
  it('inserts a 3d block from dialog formData grouped under insertModel', async () => {
    const { api, raw, service, commands } = makeCommandApi();
    raw.views.dialogs.open = vi.fn(async () => ({
      id: 'ok',
      formData: {
        insertModel: {
          resource: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          title: '机械臂',
          height: '460',
          view: 'front',
          grid: 'true',
        },
      },
    }));
    await registerCommands(api, service);
    await commands.get('threeDCodeblocks.insertBlock')!();

    expect(raw.commands.execute).toHaveBeenCalledTimes(1);
    const [commandName, text] = raw.commands.execute.mock.calls[0] as unknown as [string, string];
    expect(commandName).toBe('insertText');
    expect(text).toContain('```3d');
    expect(text).toContain('file: :/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    expect(text).toContain('title: 机械臂');
    expect(text).toContain('height: 460');
    expect(text).toContain('view: front');
    expect(text).toContain('grid: true');
    expect(text).not.toContain('autorotate');
  });

  it('also works when Joplin keys the form as "null"', async () => {
    const { api, raw, service, commands } = makeCommandApi();
    raw.views.dialogs.open = vi.fn(async () => ({
      id: 'ok',
      formData: {
        null: {
          resource: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          title: 'Robot',
          height: '400',
          view: 'iso',
        },
      },
    }));
    await registerCommands(api, service);
    await commands.get('threeDCodeblocks.insertBlock')!();
    expect(raw.commands.execute).toHaveBeenCalledTimes(1);
    expect((raw.commands.execute.mock.calls[0] as unknown as string[])[1]).toContain('title: Robot');
  });

  it('does nothing when the insert dialog is cancelled', async () => {
    const { api, raw, service, commands } = makeCommandApi();
    await registerCommands(api, service);
    await commands.get('threeDCodeblocks.insertBlock')!();
    expect(raw.commands.execute).not.toHaveBeenCalled();
  });

  it('prompts to import when no models are attached yet', async () => {
    const { api, raw, service, commands } = makeCommandApi();
    (service.listModelResources as any).mockResolvedValueOnce([]);
    await registerCommands(api, service);
    await commands.get('threeDCodeblocks.insertBlock')!();
    expect(raw.views.dialogs.showMessageBox).toHaveBeenCalled();
  });

  it('imports a GLB file as a Joplin resource and inserts a block', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tdc-cmd-'));
    const filePath = path.join(tmpDir, 'model.stl');
    await fs.writeFile(filePath, Buffer.from('solid m\nendsolid m\n'));
    try {
      const { api, raw, service, commands } = makeCommandApi();
      raw.views.dialogs.showOpenDialog = vi.fn(async () => [filePath]) as any;
      await registerCommands(api, service);
      await commands.get('threeDCodeblocks.importFile')!();

      expect(raw.data.post).toHaveBeenCalledWith(
        ['resources'],
        null,
        { title: 'model.stl' },
        [{ path: filePath }],
      );
      expect(service.invalidateResourceIndex).toHaveBeenCalled();
      expect(raw.commands.execute).toHaveBeenCalledTimes(1);
      expect((raw.commands.execute.mock.calls[0] as unknown as string[])[1]).toContain('file: :/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('exports the original model bytes to a chosen folder', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tdc-export-'));
    try {
      const { api, raw, service, commands } = makeCommandApi();
      raw.views.dialogs.open = vi.fn(async () => ({
        id: 'ok',
        formData: { exportModel: { resourceId: ':/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' } },
      }));
      raw.views.dialogs.showOpenDialog = vi.fn(async () => [dir]) as any;
      await registerCommands(api, service);
      await commands.get('threeDCodeblocks.exportFile')!();

      expect(service.readResourceBuffer).toHaveBeenCalledWith('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
      const written = await fs.readFile(path.join(dir, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.glb'), 'utf8');
      expect(written).toBe('original glb bytes');
      expect(raw.views.dialogs.showToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('does not overwrite an existing exported file', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tdc-export-'));
    const existing = path.join(dir, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.glb');
    await fs.writeFile(existing, 'previous export');
    try {
      const { api, raw, service, commands } = makeCommandApi();
      raw.views.dialogs.open = vi.fn(async () => ({
        id: 'ok',
        formData: { exportModel: { resource: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' } },
      }));
      raw.views.dialogs.showOpenDialog = vi.fn(async () => [dir]) as any;
      await registerCommands(api, service);
      await commands.get('threeDCodeblocks.exportFile')!();

      expect(await fs.readFile(existing, 'utf8')).toBe('previous export');
      expect(await fs.readFile(path.join(dir, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa (1).glb'), 'utf8')).toBe('original glb bytes');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
