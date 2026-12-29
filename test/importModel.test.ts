import { Buffer } from 'node:buffer';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { prepareGltfImport } from '../src/main/importModel';
import { ModelLoadError } from '../src/main/resourceLoader';

const fixtures = path.resolve(__dirname, 'fixtures');

describe('prepareGltfImport', () => {
  it('embeds sibling .bin and texture files as data URIs', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tdc-import-'));
    try {
      const prepared = await prepareGltfImport(path.join(fixtures, 'cube.gltf'), 10 * 1024 * 1024, { tmpDir });
      expect(prepared.rewritten).toBe(true);
      expect(prepared.warnings).toEqual([]);
      expect(prepared.uploadPath.startsWith(tmpDir)).toBe(true);

      const output = JSON.parse(await fs.readFile(prepared.uploadPath, 'utf8'));
      expect(output.buffers[0].uri).toMatch(/^data:application\/octet-stream;base64,/);
      expect(output.images[0].uri).toMatch(/^data:image\/png;base64,/);
      expect(output.buffers[0].uri).not.toContain('cube.bin');
      await prepared.cleanup();
      await expect(fs.access(prepared.uploadPath)).rejects.toThrow();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('keeps the original file and reports missing external files', async () => {
    const prepared = await prepareGltfImport(path.join(fixtures, 'broken.gltf'), 10 * 1024 * 1024);
    expect(prepared.rewritten).toBe(false);
    expect(prepared.uploadPath).toBe(path.join(fixtures, 'broken.gltf'));
    expect(prepared.warnings).toHaveLength(2);
    expect(prepared.warnings.join(' ')).toContain('missing.bin');
    expect(prepared.warnings.join(' ')).toContain('missing.png');
  });

  it('does not read files outside the glTF directory', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tdc-import-'));
    try {
      const gltfDir = path.join(tmpDir, 'models');
      await fs.mkdir(gltfDir);
      await fs.writeFile(path.join(tmpDir, 'secret.bin'), Buffer.from('not for the model'));
      const gltfPath = path.join(gltfDir, 'escape.gltf');
      await fs.writeFile(gltfPath, JSON.stringify({
        asset: { version: '2.0' },
        buffers: [{ uri: '../secret.bin', byteLength: 16 }],
        scenes: [{ nodes: [] }],
      }));
      const prepared = await prepareGltfImport(gltfPath, 10 * 1024 * 1024);
      expect(prepared.rewritten).toBe(false);
      expect(prepared.warnings[0]).toContain('outside the glTF folder');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('reports invalid JSON as INVALID_GLTF', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tdc-import-'));
    try {
      const gltfPath = path.join(tmpDir, 'broken.gltf');
      await fs.writeFile(gltfPath, '{ definitely not json');
      await expect(prepareGltfImport(gltfPath, 1024 * 1024)).rejects.toBeInstanceOf(ModelLoadError);
      await expect(prepareGltfImport(gltfPath, 1024 * 1024)).rejects.toMatchObject({ code: 'INVALID_GLTF' });
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
