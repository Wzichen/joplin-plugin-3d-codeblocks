import fs from 'node:fs/promises';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  collectExternalUris,
  collectMtlTextureUris,
  isLikelyBinaryStl,
  parseInlineGltf,
  parseModelFile,
  resolveModelKind,
} from '../src/viewer/modelLoaders';

const fixtures = path.resolve(__dirname, 'fixtures');

async function readFixture(name: string) {
  const buffer = await fs.readFile(path.join(fixtures, name));
  const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  return { name, extension: name.split('.').pop() || '', buffer: arrayBuffer };
}

describe('modelLoaders (three.js parsing layer)', () => {
  beforeAll(() => {
    // Minimal URL.createObjectURL polyfill if running in older runtimes.
    if (typeof URL.createObjectURL !== 'function') {
      (URL as any).createObjectURL = () => `blob:${Math.random()}`;
      (URL as any).revokeObjectURL = () => {};
    }
    if (typeof (globalThis as any).ProgressEvent === 'undefined') {
      (globalThis as any).ProgressEvent = class ProgressEvent extends Event {
        public readonly lengthComputable: boolean;
        public readonly loaded: number;
        public readonly total: number;
        constructor(type: string, init: any = {}) {
          super(type);
          this.lengthComputable = Boolean(init.lengthComputable);
          this.loaded = Number(init.loaded ?? 0);
          this.total = Number(init.total ?? 0);
        }
      };
    }
    if (typeof (globalThis as any).DOMParser === 'undefined' || typeof (globalThis as any).document === 'undefined') {
      const { JSDOM } = require('jsdom');
      const dom = new JSDOM('<!doctype html><html><body></body></html>');
      (globalThis as any).DOMParser = dom.window.DOMParser;
      (globalThis as any).document = dom.window.document;
      const createElementNS = dom.window.document.createElementNS.bind(dom.window.document);
      dom.window.document.createElementNS = (namespace: string, tagName: string) => {
        const element = createElementNS(namespace, tagName);
        if (tagName.toLowerCase() === 'img') {
          let srcValue = '';
          Object.defineProperty(element, 'src', {
            get: () => srcValue,
            set: (value: string) => {
              srcValue = value;
              if (value) queueMicrotask(() => element.dispatchEvent(new dom.window.Event('load')));
            },
          });
        }
        return element;
      };
    }
  });

  it('parses a binary GLB with materials and animations', async () => {
    const file = await readFixture('ribbon.glb');
    expect(resolveModelKind('glb', file.buffer)).toBe('glb');
    const parsed = await parseModelFile(file, [], '#4f7cff');
    expect(parsed.kind).toBe('glb');
    expect(parsed.meshCount).toBe(1);
    expect(parsed.triangleCount).toBeGreaterThan(500);
    expect(parsed.animations).toHaveLength(1);
    expect(parsed.animations[0].name).toBe('Turn slowly');
    expect(parsed.radius).toBeGreaterThan(0);
  });

  it('parses ASCII STL and applies the chosen colour', async () => {
    const file = await readFixture('gem.stl');
    expect(isLikelyBinaryStl(file.buffer)).toBe(false);
    expect(resolveModelKind('stl', file.buffer)).toBe('stl');
    const parsed = await parseModelFile(file, [], '#ffb347');
    expect(parsed.kind).toBe('stl');
    expect(parsed.triangleCount).toBe(20);
    const mesh = (parsed.root as any).children[0];
    expect(mesh.material.color.getHexString()).toBe('ffb347');
  });

  it('parses binary STL', async () => {
    const file = await readFixture('ring.stl');
    expect(isLikelyBinaryStl(file.buffer)).toBe(true);
    const parsed = await parseModelFile(file, [], '#4f7cff');
    expect(parsed.kind).toBe('stl');
    expect(parsed.triangleCount).toBe(20 * 56 * 2);
  });

  it('parses inline glTF JSON with embedded data-URI geometry and vertex colours', async () => {
    const geoPositions = [0, 0, 0, 1, 0, 0, 0, 1, 0];
    const bin = Buffer.from(new Float32Array(geoPositions).buffer);
    const json = JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bin.length }],
      buffers: [{ byteLength: bin.length, uri: `data:application/octet-stream;base64,${bin.toString('base64')}` }],
    });
    expect(collectExternalUris('gltf-inline', json)).toEqual([]);
    const parsed = await parseInlineGltf(json, []);
    expect(parsed.kind).toBe('gltf-inline');
    expect(parsed.triangleCount).toBe(1);
  });

  it('renders the copy-paste inline example embedded in README', async () => {
    const readme = await fs.readFile(path.resolve(__dirname, '..', 'README.md'), 'utf8');
    const match = readme.match(/```gltf\n([\s\S]*?)\n```/);
    expect(match, 'README should contain a ```gltf example block').toBeTruthy();
    const parsed = await parseInlineGltf(match![1], []);
    expect(parsed.kind).toBe('gltf-inline');
    expect(parsed.triangleCount).toBe(4);
    expect(parsed.meshCount).toBe(1);
  });

  it('lists external URIs of a .gltf file', async () => {
    const text = await fs.readFile(path.join(fixtures, 'cube.gltf'), 'utf8');
    const buffer = new TextEncoder().encode(text).buffer;
    expect(collectExternalUris('gltf', buffer).sort()).toEqual(['checker.png', 'cube.bin']);
  });

  it('extracts OBJ mtllib and MTL texture references', async () => {
    const obj = await fs.readFile(path.join(fixtures, 'painted.obj'), 'utf8');
    const mtl = await fs.readFile(path.join(fixtures, 'painted.mtl'), 'utf8');
    expect(collectExternalUris('obj', obj)).toEqual(['painted.mtl']);
    expect(collectExternalUris('mtl', mtl)).toEqual(['checker.png']);
    expect(collectMtlTextureUris('newmtl A\nmap_Kd -o 0 0 0 tex.png\n')).toEqual(['tex.png']);
  });

  it('parses OBJ with external MTL and texture', async () => {
    const file = await readFixture('painted.obj');
    expect(resolveModelKind('obj', file.buffer)).toBe('obj');
    const mtl = await readFixture('painted.mtl');
    const texture = await readFixture('checker.png');
    const parsed = await parseModelFile(file, [
      { uri: 'painted.mtl', bytes: mtl.buffer, mime: 'text/plain', name: 'painted.mtl' },
      { uri: 'checker.png', bytes: texture.buffer, mime: 'image/png', name: 'checker.png' },
    ], '#4f7cff');
    expect(parsed.kind).toBe('obj');
    expect(parsed.triangleCount).toBe(12);
    expect(parsed.meshCount).toBeGreaterThan(0);
  });

  it('parses ASCII PLY, binary PLY and PLY point clouds', async () => {
    for (const name of ['colored.ply', 'binary.ply']) {
      const file = await readFixture(name);
      expect(resolveModelKind('ply', file.buffer)).toBe('ply');
      const parsed = await parseModelFile(file, [], '#4f7cff');
      expect(parsed.kind).toBe('ply');
      expect(parsed.triangleCount).toBe(4);
    }
    const cloud = await readFixture('cloud.ply');
    const parsedCloud = await parseModelFile(cloud, [], '#4f7cff');
    expect(parsedCloud.pointCount).toBe(64);
    expect(parsedCloud.triangleCount).toBe(0);
  });

  it('parses 3MF ZIP packages', async () => {
    const file = await readFixture('pyramid.3mf');
    expect(resolveModelKind('3mf', file.buffer)).toBe('3mf');
    expect(resolveModelKind('', file.buffer)).toBe('3mf');
    const parsed = await parseModelFile(file, [], '#4f7cff');
    expect(parsed.kind).toBe('3mf');
    expect(parsed.triangleCount).toBe(4);
  });

  it('reports Draco compression and unsupported glTF versions clearly', async () => {
    const dracoJson = JSON.stringify({
      asset: { version: '2.0' },
      extensionsRequired: ['KHR_draco_mesh_compression'],
      scenes: [{ nodes: [] }],
    });
    await expect(parseInlineGltf(dracoJson, [])).rejects.toThrow(/Draco compression/);

    const oldJson = JSON.stringify({ asset: { version: '1.0' }, scenes: [] });
    await expect(parseInlineGltf(oldJson, [])).rejects.toThrow(/Only glTF 2\.x/);
  });
});
