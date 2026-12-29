import { Buffer } from 'node:buffer';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mimeForName } from '../shared/uri';
import { ModelLoadError } from './resourceLoader';

export interface PreparedGltfImport {
  uploadPath: string;
  warnings: string[];
  cleanup: () => Promise<void>;
  rewritten: boolean;
}

interface GltfLike {
  buffers?: Array<{ uri?: string }>;
  images?: Array<{ uri?: string }>;
  [key: string]: unknown;
}

function isInlineOrRemote(uri: string): boolean {
  return /^(data:|https?:|blob:|:\/|joplin:\/\/)/i.test(uri);
}

function decodeFileUri(uri: string): string {
  const withoutQuery = uri.replace(/[?#].*$/, '').replace(/\\/g, '/');
  try {
    return decodeURIComponent(withoutQuery);
  } catch {
    return withoutQuery;
  }
}

/**
 * When importing a .gltf file, inline its sibling .bin/textures as data URIs so
 * the note only needs one self-contained Joplin resource. Remote and Joplin
 * resource URIs are left untouched. Paths escaping the glTF directory are
 * never read.
 */
export async function prepareGltfImport(
  filePath: string,
  maxBytes: number,
  options: {
    tmpDir?: string;
    readFile?: (path: string) => Promise<Buffer>;
    writeFile?: (path: string, data: string) => Promise<void>;
    removeFile?: (path: string) => Promise<void>;
    fileExists?: (path: string) => Promise<boolean>;
  } = {},
): Promise<PreparedGltfImport> {
  const readFile = options.readFile ?? ((target: string) => fs.readFile(target));
  const writeFile = options.writeFile ?? ((target: string, data: string) => fs.writeFile(target, data, 'utf8'));
  const removeFile = options.removeFile ?? ((target: string) => fs.rm(target, { force: true }));
  const fileExists = options.fileExists ?? (async (target: string) => {
    try {
      await fs.access(target);
      return true;
    } catch {
      return false;
    }
  });

  const original = await readFile(filePath);
  if (original.length > maxBytes) {
    throw new ModelLoadError('TOO_LARGE', 'The glTF file is larger than the configured maximum model size.');
  }

  let gltf: GltfLike;
  try {
    const parsed = JSON.parse(original.toString('utf8').replace(/^\uFEFF/, ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('The root value is not an object.');
    }
    gltf = parsed as GltfLike;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new ModelLoadError('INVALID_GLTF', `This is not valid glTF JSON: ${message}`);
  }

  const baseDir = path.dirname(path.resolve(filePath));
  const warnings: string[] = [];
  const resources = [
    ...(Array.isArray(gltf.buffers) ? gltf.buffers : []),
    ...(Array.isArray(gltf.images) ? gltf.images : []),
  ];
  let rewritten = false;
  let addedBytes = 0;

  for (const resource of resources) {
    const uri = typeof resource?.uri === 'string' ? resource.uri.trim() : '';
    if (!uri || isInlineOrRemote(uri)) continue;

    if (/^[a-z][a-z0-9+.-]*:/i.test(uri) && !/^[a-z]:[\\/]/i.test(uri)) {
      warnings.push(`Skipped unsupported external URI "${uri}".`);
      continue;
    }

    const relativePath = decodeFileUri(uri);
    const resolved = path.resolve(baseDir, relativePath);
    const relativeToBase = path.relative(baseDir, resolved);
    if (relativeToBase.startsWith('..') || path.isAbsolute(relativeToBase)) {
      warnings.push(`Skipped external file outside the glTF folder: "${uri}".`);
      continue;
    }
    if (!(await fileExists(resolved))) {
      warnings.push(`Missing external file "${uri}"; the viewer will report it until it is attached.`);
      continue;
    }

    const data = await readFile(resolved);
    addedBytes += data.length;
    if (original.length + addedBytes > maxBytes) {
      throw new ModelLoadError(
        'TOO_LARGE',
        'The self-contained glTF would be larger than the configured maximum model size. Increase the limit or import a GLB instead.',
      );
    }
    resource.uri = `data:${mimeForName(resolved)};base64,${data.toString('base64')}`;
    rewritten = true;
  }

  if (!rewritten) {
    return {
      uploadPath: filePath,
      warnings,
      cleanup: async () => {},
      rewritten: false,
    };
  }

  const text = JSON.stringify(gltf);
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new ModelLoadError(
      'TOO_LARGE',
      'The self-contained glTF would be larger than the configured maximum model size. Increase the limit or import a GLB instead.',
    );
  }

  const tempDir = options.tmpDir ?? os.tmpdir();
  const tempPath = path.join(tempDir, `tdc-${crypto.randomUUID()}.gltf`);
  await writeFile(tempPath, text);
  return {
    uploadPath: tempPath,
    warnings,
    cleanup: async () => {
      try {
        await removeFile(tempPath);
      } catch {
        // A leftover temporary file is harmless and will be cleaned by the OS.
      }
    },
    rewritten: true,
  };
}
