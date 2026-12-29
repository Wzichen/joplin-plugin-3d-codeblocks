import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const tar = require('tar');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const publish = path.join(root, 'publish');
const src = path.join(root, 'src');

const apiAlias = path.join(src, 'api.ts');

async function main() {
  await fs.rm(dist, { recursive: true, force: true });
  await fs.rm(publish, { recursive: true, force: true });
  await fs.mkdir(dist, { recursive: true });
  await fs.mkdir(publish, { recursive: true });

  // Main plugin process. The "api" import is resolved to our tiny typed wrapper
  // around Joplin's injected global `joplin` object.
  await build({
    entryPoints: [path.join(src, 'index.ts')],
    outfile: path.join(dist, 'index.js'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    alias: { api: apiAlias },
    legalComments: 'none',
    logLevel: 'info',
  });

  // Markdown-it content script. Joplin requires the module to expose `default`.
  await build({
    entryPoints: [path.join(src, 'markdownItPlugin.ts')],
    outfile: path.join(dist, 'markdownItPlugin.js'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node18',
    legalComments: 'none',
    logLevel: 'info',
  });

  // Browser runtime loaded as a plugin asset in the note viewer.
  await build({
    entryPoints: [path.join(src, 'viewer', 'runtime.ts')],
    outfile: path.join(dist, 'threeDViewer.js'),
    bundle: true,
    platform: 'browser',
    format: 'iife',
    target: ['chrome110'],
    minify: true,
    legalComments: 'none',
    logLevel: 'info',
  });

  await fs.copyFile(path.join(src, 'threeDViewer.css'), path.join(dist, 'threeDViewer.css'));
  await fs.copyFile(path.join(src, 'manifest.json'), path.join(dist, 'manifest.json'));
  const noticePath = path.join(root, 'THIRD_PARTY_NOTICES.txt');
  const threeLicense = await fs.readFile(path.join(root, 'node_modules', 'three', 'LICENSE'), 'utf8');
  const notice = `Bundled third-party software
============================

three.js (https://threejs.org/) — used under the MIT license.
Includes OrbitControls, GLTFLoader, STLLoader, RoomEnvironment and MeshoptDecoder
from three.js/examples.

--- three.js license ---
${threeLicense.trim()}
`;
  await fs.writeFile(noticePath, notice, 'utf8');
  await fs.copyFile(noticePath, path.join(dist, 'THIRD_PARTY_NOTICES.txt'));

  const manifest = JSON.parse(await fs.readFile(path.join(dist, 'manifest.json'), 'utf8'));
  const jplName = `${manifest.id}.jpl`;
  const jplPath = path.join(publish, jplName);
  const files = (await fs.readdir(dist)).sort();

  await tar.create(
    {
      cwd: dist,
      file: jplPath,
      portable: true,
      noMtime: true,
    },
    files,
  );

  let commitInfo = '';
  try {
    const branch = execSync('git rev-parse --abbrev-ref HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    const commit = execSync('git rev-parse HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (commit) commitInfo = `${branch === 'HEAD' ? 'main' : branch}:${commit}`;
  } catch {
    // Git metadata is optional in the info file.
  }
  const hash = crypto.createHash('sha256').update(await fs.readFile(jplPath)).digest('hex');
  const info = {
    ...manifest,
    _publish_hash: `sha256:${hash}`,
    _publish_commit: commitInfo,
  };
  await fs.writeFile(path.join(publish, `${manifest.id}.json`), `${JSON.stringify(info, null, 2)}\n`);

  const sizes = [];
  for (const file of files) {
    const stat = await fs.stat(path.join(dist, file));
    sizes.push(`${file}: ${(stat.size / 1024).toFixed(1)} KiB`);
  }
  console.log(`\nBuilt ${path.relative(root, jplPath)} (${((await fs.stat(jplPath)).size / 1024).toFixed(1)} KiB)`);
  console.log(sizes.join('\n'));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
