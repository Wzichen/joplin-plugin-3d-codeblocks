import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import MarkdownIt from 'markdown-it';
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixturesDir = path.join(root, 'test', 'fixtures');
const distDir = path.join(root, 'dist');
const artifactsDir = path.join(root, 'test-artifacts');
await fs.mkdir(artifactsDir, { recursive: true });

const contentScriptModule = require(path.join(distDir, 'markdownItPlugin.js'));
assert.equal(typeof contentScriptModule.default, 'function', 'content script must export a default function');

const cubeGltfText = await fs.readFile(path.join(fixturesDir, 'cube.gltf'), 'utf8');

const baseSettings = {
  defaultHeight: 400,
  defaultView: 'iso',
  defaultStlColor: '',
  showGrid: false,
  autoRotate: false,
  autoplayAnimations: true,
  maxLiveViews: 6,
};

function renderMarkdown(markdown, settings = baseSettings) {
  const md = new MarkdownIt({ html: true, linkify: false });
  const contentModule = contentScriptModule.default({ contentScriptId: 'threeDCodeblock' });
  md.use(contentModule.plugin, { settingValue: (key) => settings[key] });
  return md.render(markdown);
}

const mockBridge = `
<script>
window.__TDC_E2E__ = true;
(function () {
  const mimeFor = (name) => {
    const ext = name.toLowerCase().split('.').pop();
    if (ext === 'glb') return 'model/gltf-binary';
    if (ext === 'gltf') return 'model/gltf+json';
    if (ext === 'stl') return 'model/stl';
    if (ext === 'obj' || ext === 'mtl') return 'text/plain';
    if (ext === 'ply') return 'application/octet-stream';
    if (ext === '3mf') return 'model/3mf';
    if (ext === 'bin') return 'application/octet-stream';
    if (ext === 'png') return 'image/png';
    return 'application/octet-stream';
  };
  const toBase64 = (bytes) => {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  };
  const load = async (relative) => {
    if (relative.includes('missing')) return null;
    const response = await fetch('/test/fixtures/' + relative.replace(/^\\.\\//, ''));
    if (!response.ok) return null;
    return new Uint8Array(await response.arrayBuffer());
  };
  window.webviewApi = {
    postMessage: async (_contentScriptId, message) => {
      if (!message || typeof message !== 'object') return { ok: false, error: 'Invalid request' };
      if (message.type === 'tdc:loadModel') {
        const src = String(message.src || '');
        if (/^https?:/i.test(src)) {
          return { ok: false, code: 'REMOTE_DISABLED', error: 'Remote model URLs are disabled in this harness.' };
        }
        const relative = src.replace(/^fixtures\\//, '');
        const bytes = await load(relative);
        if (!bytes) {
          return { ok: false, code: 'RESOURCE_NOT_FOUND', error: 'No Joplin attachment matches "' + src + '". Attach the model to a note and use its resource link (:/id).' };
        }
        const name = relative.split('/').pop();
        return {
          ok: true,
          data: { name, base64: toBase64(bytes), size: bytes.length, extension: name.split('.').pop().toLowerCase(), mime: mimeFor(name) },
          warnings: [],
        };
      }
      if (message.type === 'tdc:loadResources') {
        const resources = [];
        for (const uri of message.uris || []) {
          if (/^https?:/i.test(uri)) {
            resources.push({ uri, ok: false, code: 'REMOTE_DISABLED', error: 'External resource "' + uri + '" is a web address. Enable "Allow external resources" in the plugin settings to load it.' });
            continue;
          }
          const bytes = await load(uri);
          if (!bytes) {
            resources.push({ uri, ok: false, code: 'RESOURCE_NOT_FOUND', error: 'Missing external resource "' + uri + '". Attach the .bin or texture file to Joplin as a resource, or embed it in the model.' });
            continue;
          }
          resources.push({ uri, ok: true, base64: toBase64(bytes), name: uri.split('/').pop(), mime: mimeFor(uri), size: bytes.length });
        }
        return { ok: true, data: { resources }, warnings: [] };
      }
      if (message.type === 'tdc:exportModel') {
        const relative = String(message.src || '').replace(/^fixtures\\//, '');
        const bytes = await load(relative);
        if (!bytes) return { ok: false, code: 'RESOURCE_NOT_FOUND', error: 'No Joplin attachment matches "' + message.src + '".' };
        const name = relative.split('/').pop();
        window.__TDC_EXPORT_REQUESTS__ = window.__TDC_EXPORT_REQUESTS__ || [];
        window.__TDC_EXPORT_REQUESTS__.push({ src: message.src, bytes: Array.from(bytes) });
        return { ok: true, data: { id: 'mock-id', name, path: 'C:\\\\Downloads\\\\' + name, size: bytes.length } };
      }
      return { ok: false, error: 'Unknown request' };
    },
  };
})();
</script>`;

const pageStyle = `
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #f3f5f9; color: #1c2430; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", "PingFang SC", "Microsoft YaHei", sans-serif; }
  #joplin-container-content { max-width: 1180px; margin: 0 auto; padding: 28px 22px 64px; }
  #rendered-md { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 16px; align-items: start; }
  #rendered-md > h1, #rendered-md > h2, #rendered-md > p, #rendered-md > .tdc-block--invalid { grid-column: 1 / -1; }
  #rendered-md > h1 { margin: 0 0 6px; font-size: 27px; line-height: 1.2; letter-spacing: -0.02em; }
  #rendered-md > p { margin: 0 0 16px; color: #5d6878; font-size: 14px; line-height: 1.55; }
  #rendered-md > h2 { margin: 18px 0 4px; font-size: 16px; }
  .tdc-block { margin: 8px 0 10px !important; box-shadow: 0 6px 22px rgba(28, 36, 48, 0.06); }
  .tdc-block[data-tdc-src="fixtures/broken.gltf"], .tdc-block[data-tdc-src="fixtures/missing.glb"] { grid-column: 1 / -1; }
  .tdc-block[data-tdc-src="fixtures/broken.gltf"] .tdc-mount { height: 240px !important; }
  .tdc-block[data-tdc-src="fixtures/missing.glb"] .tdc-mount { height: 210px !important; }
  .demo #rendered-md { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 18px; }
  .demo #rendered-md > h1 { font-size: 30px; }
  .demo .tdc-block { margin-top: 10px !important; }
  .demo #rendered-md > h1 { margin-top: 4px; }
  .compact #rendered-md { display: block; max-width: 860px; }
  .compact .tdc-block { margin: 14px 0 !important; }
  .compact .tdc-block .tdc-mount { height: 500px !important; }
</style>`;

function pageHtml(markdown, settings, bodyClass = '') {
  const rendered = renderMarkdown(markdown, settings);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>3D Codeblocks test page</title>
  <link rel="stylesheet" href="/dist/threeDViewer.css">
  ${pageStyle}
</head>
<body class="${bodyClass}">
  <div id="joplin-container-content"><div id="rendered-md">${rendered}</div></div>
  ${mockBridge}
  <script src="/dist/threeDViewer.js"></script>
</body>
</html>`;
}

const functionalMarkdown = [
  '# 3D Codeblocks',
  'Functional harness for the Joplin plugin viewer: GLB, glTF, STL, animations, interactions, warnings and errors.',
  '',
  '```3d',
  'file: fixtures/ribbon.glb',
  'title: Ocean Ribbon',
  'height: 340',
  'view: iso',
  'grid: true',
  '```',
  '',
  '```3d',
  'file: fixtures/cube.gltf',
  'title: Checkered Cube',
  'height: 340',
  'view: 35, 22, 1.15',
  'autorotate: true',
  '```',
  '',
  '```gltf',
  cubeGltfText.trim(),
  '```',
  '',
  '```3d',
  'file: fixtures/gem.stl',
  'title: Gem STL',
  'height: 340',
  'view: front',
  'color: #ffb347',
  '```',
  '',
  '```3d',
  'file: fixtures/ring.stl',
  'title: Ring STL',
  'height: 340',
  'view: top',
  '```',
  '',
  '```3d',
  'file: fixtures/ribbon.glb',
  'title: Unknown key demo',
  'height: 340',
  'mystery: yes',
  '```',
  '',
  '```3d',
  'file: fixtures/broken.gltf',
  'title: Missing dependencies',
  'height: 240',
  '```',
  '',
  '```3d',
  'file: fixtures/missing.glb',
  'title: Missing attachment',
  'height: 210',
  '```',
  '',
  '```3d',
  'file: fixtures/ribbon.glb',
  'height: 40',
  '```',
].join('\n');

const demoMarkdown = [
  '# 3D Codeblocks for Joplin',
  'GLB · glTF · STL — orbit, zoom, pan, play animations, and keep models inside your notes.',
  '',
  '```3d',
  'file: fixtures/ribbon.glb',
  'title: Ocean Ribbon',
  'height: 430',
  'grid: true',
  '```',
  '',
  '```3d',
  'file: fixtures/cube.gltf',
  'title: Checkered Cube',
  'height: 430',
  'view: 35, 22, 1.1',
  '```',
  '',
  '```3d',
  'file: fixtures/gem.stl',
  'title: Gem STL',
  'height: 430',
  'view: front',
  'color: #ffb347',
  '```',
].join('\n');

const evictionMarkdown = [
  '# Live-view eviction test',
  '',
  ...[1, 2, 3, 4].flatMap((number) => [
    '```3d',
    'file: fixtures/ribbon.glb',
    `title: Ribbon ${number}`,
    'height: 500',
    '```',
    '',
  ]),
].join('\n');

const formatsMarkdown = [
  '# v1.1 formats',
  'OBJ + MTL, ASCII PLY, binary PLY, PLY point cloud and 3MF.',
  '',
  '```3d',
  'file: fixtures/painted.obj',
  'title: Textured OBJ',
  'height: 280',
  '```',
  '',
  '```3d',
  'file: fixtures/colored.ply',
  'title: ASCII PLY',
  'height: 280',
  '```',
  '',
  '```3d',
  'file: fixtures/binary.ply',
  'title: Binary PLY',
  'height: 280',
  '```',
  '',
  '```3d',
  'file: fixtures/cloud.ply',
  'title: PLY Point Cloud',
  'height: 280',
  '```',
  '',
  '```3d',
  'file: fixtures/pyramid.3mf',
  'title: 3MF Print Model',
  'height: 280',
  '```',
].join('\n');

const pages = {
  '/functional': pageHtml(functionalMarkdown, { ...baseSettings, maxLiveViews: 6 }),
  '/formats': `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/dist/threeDViewer.css">
    <style>body { margin:0; background:#f3f5f9; color:#1c2430; font-family:sans-serif; } #rendered-md { display:grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap:0 12px; align-items:start; max-width:1320px; margin:0 auto; padding:16px; } #rendered-md h1, #rendered-md p { grid-column:1 / -1; }</style>
  </head><body><div id="rendered-md">${renderMarkdown(formatsMarkdown, { ...baseSettings, maxLiveViews: 12 })}</div>${mockBridge}<script src="/dist/threeDViewer.js"></script></body></html>`,
  '/demo': pageHtml(demoMarkdown, { ...baseSettings, maxLiveViews: 6 }, 'demo'),
  '/dark': `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/dist/threeDViewer.css">
    <style>html, body { margin:0; background:#1d1f24; color:#e2e8f0; } .wrap { max-width: 760px; margin: 24px auto; padding: 0 16px; }</style>
  </head><body><div class="wrap" id="rendered-md">${renderMarkdown([
    '```3d',
    'file: fixtures/gem.stl',
    'title: Dark theme STL',
    'height: 420',
    '```',
  ].join('\n'), baseSettings)}</div>${mockBridge}<script src="/dist/threeDViewer.js"></script></body></html>`,
  '/eviction': pageHtml(evictionMarkdown, { ...baseSettings, maxLiveViews: 2 }, 'compact'),
};

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.stl': 'model/stl',
};

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname === '/favicon.ico') {
      response.writeHead(204);
      response.end();
      return;
    }
    if (pages[url.pathname]) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(pages[url.pathname]);
      return;
    }
    let filePath = null;
    if (url.pathname.startsWith('/dist/')) {
      filePath = path.join(distDir, path.basename(url.pathname));
    } else if (url.pathname.startsWith('/test/fixtures/')) {
      filePath = path.join(fixturesDir, path.basename(decodeURIComponent(url.pathname)));
    }
    if (!filePath) {
      response.writeHead(404);
      response.end('not found');
      return;
    }
    const content = await fs.readFile(filePath);
    response.writeHead(200, { 'content-type': mimeTypes[path.extname(filePath).toLowerCase()] || 'application/octet-stream' });
    response.end(content);
  } catch (error) {
    response.writeHead(404);
    response.end('not found');
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
const baseUrl = `http://127.0.0.1:${address.port}`;

const chromePath = process.env.CHROME_PATH
  || ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find((candidate) => {
    try { return require('node:fs').existsSync(candidate); } catch { return false; }
  });
assert.ok(chromePath, 'Chrome or Edge is required for the browser test');

const browser = await chromium.launch({
  headless: true,
  executablePath: chromePath,
  args: [
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--enable-unsafe-swiftshader',
    '--disable-gpu-sandbox',
    '--no-sandbox',
  ],
});

const pageErrors = [];
const consoleErrors = [];
const browserContext = await browser.newContext({ viewport: { width: 1400, height: 1800 }, deviceScaleFactor: 1 });
const page = await browserContext.newPage();
page.on('pageerror', (error) => pageErrors.push(error.message));
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text());
});

async function getDebug() {
  return page.evaluate(() => window.__tdcDebug?.list?.() ?? []);
}

function distance3(a, b) {
  if (!a || !b) return Infinity;
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

async function clickAction(index, action) {
  const block = page.locator('.tdc-block[data-tdc-block="true"]').nth(index);
  await block.locator(`[data-tdc-action="${action}"]`).click();
  await page.waitForTimeout(150);
}

async function canvasBox(index) {
  const box = await page.locator('.tdc-block[data-tdc-block="true"]').nth(index).locator('canvas.tdc-canvas').boundingBox();
  assert.ok(box, 'viewer canvas must have a bounding box');
  return box;
}

function analyzePng(buffer) {
  const png = PNG.sync.read(buffer);
  const unique = new Set();
  let count = 0;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < png.data.length; i += 4) {
    const r = png.data[i];
    const g = png.data[i + 1];
    const b = png.data[i + 2];
    unique.add((r << 16) | (g << 8) | b);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    sum += lum;
    sumSq += lum * lum;
    count += 1;
  }
  const mean = sum / count;
  return { uniqueColors: unique.size, stdDev: Math.sqrt(Math.max(0, sumSq / count - mean * mean)) };
}

try {
  // ---------------------------------------------------------------- functional
  await page.goto(`${baseUrl}/functional`, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('.tdc-viewer[data-state="ready"]').length === 6, null, { timeout: 90000 });
  await page.waitForFunction(() => document.querySelectorAll('.tdc-viewer[data-state="error"]').length === 2, null, { timeout: 30000 });
  await page.waitForTimeout(600);

  let debug = await getDebug();
  assert.equal(debug.length, 8, 'six valid and two failing viewers should be registered');
  const states = debug.map((item) => item.state);
  assert.deepEqual(states, ['ready', 'ready', 'ready', 'ready', 'ready', 'ready', 'error', 'error']);
  assert.deepEqual(debug.slice(0, 6).map((item) => item.kind), ['glb', 'gltf', 'gltf-inline', 'stl', 'stl', 'glb']);
  for (const item of debug.slice(0, 6)) {
    assert.ok(item.meshCount >= 1, 'each loaded model should have at least one mesh');
    assert.ok(item.triangleCount >= 12, 'each loaded model should have triangles');
    assert.ok(item.renderCalls >= 1, 'each live viewer should have rendered a frame');
    assert.ok(item.renderedTriangles > 0, 'each live viewer should have submitted triangles');
  }
  assert.equal(debug[0].animationCount, 1, 'ribbon.glb should contain one animation');
  assert.equal(debug[0].playing, true, 'animations should autoplay by default');
  assert.equal(debug[1].autoRotate, true, 'autorotate: true should be applied');
  assert.equal(debug[0].grid, true, 'grid: true should be applied');
  assert.ok(!debug[0].notices.some((notice) => notice.includes('unknown key')));
  assert.ok(debug[5].notices.some((notice) => notice.includes('unknown key "mystery"')), 'unknown key warning should be shown');

  const functionalScreenshot = path.join(artifactsDir, 'functional.png');
  await page.screenshot({ path: functionalScreenshot, fullPage: true });

  // Canvas pixel content: make sure the screenshot is not a flat placeholder.
  const firstBox = await canvasBox(0);
  const canvasShot = await page.screenshot({ clip: firstBox });
  const pixelStats = analyzePng(canvasShot);
  assert.ok(pixelStats.uniqueColors > 80, `canvas should contain rendered detail (unique colors: ${pixelStats.uniqueColors})`);
  assert.ok(pixelStats.stdDev > 3, `canvas should not be a flat color (stdDev: ${pixelStats.stdDev.toFixed(2)})`);

  // Orbit with left drag.
  const initial = debug[0];
  const center = { x: firstBox.x + firstBox.width / 2, y: firstBox.y + firstBox.height / 2 };
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + 110, center.y + 46, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  debug = await getDebug();
  assert.ok(distance3(initial.camera, debug[0].camera) > 0.02, 'dragging should orbit the camera');
  const afterOrbit = debug[0];

  // Wheel zoom.
  await page.mouse.move(center.x, center.y);
  await page.mouse.wheel(0, -500);
  await page.waitForTimeout(500);
  debug = await getDebug();
  assert.ok(debug[0].distance < afterOrbit.distance - 0.001, 'wheel should zoom the camera in');

  // Reset/fit view.
  await clickAction(0, 'fit');
  await page.waitForTimeout(500);
  debug = await getDebug();
  assert.ok(distance3(debug[0].camera, initial.camera) < 0.01, 'fit should return to the configured initial view');
  assert.ok(Math.abs(debug[0].distance - initial.distance) < 0.01, 'fit should restore the initial distance');

  // Wireframe and grid toggles.
  await clickAction(0, 'wireframe');
  debug = await getDebug();
  assert.equal(debug[0].wireframe, true);
  assert.equal(await page.locator('.tdc-block[data-tdc-block="true"]').nth(0).locator('[data-tdc-action="wireframe"]').getAttribute('aria-pressed'), 'true');
  await clickAction(0, 'wireframe');
  debug = await getDebug();
  assert.equal(debug[0].wireframe, false);

  await clickAction(0, 'grid');
  debug = await getDebug();
  assert.equal(debug[0].grid, false);
  await clickAction(0, 'grid');
  debug = await getDebug();
  assert.equal(debug[0].grid, true);

  // Auto-rotate.
  await clickAction(0, 'rotate');
  debug = await getDebug();
  assert.equal(debug[0].autoRotate, true);
  const rotatingBefore = debug[0].camera;
  await page.waitForTimeout(650);
  debug = await getDebug();
  assert.ok(distance3(rotatingBefore, debug[0].camera) > 0.005, 'auto-rotate should move the camera');
  await clickAction(0, 'rotate');
  debug = await getDebug();
  assert.equal(debug[0].autoRotate, false);

  // Animation play/pause.
  await clickAction(0, 'play');
  debug = await getDebug();
  assert.equal(debug[0].playing, false, 'first click should pause animation');
  assert.equal(await page.locator('.tdc-block[data-tdc-block="true"]').nth(0).locator('[data-tdc-action="play"]').getAttribute('aria-pressed'), 'false');
  await clickAction(0, 'play');
  debug = await getDebug();
  assert.equal(debug[0].playing, true, 'second click should resume animation');

  // Expand and Escape.
  await clickAction(0, 'expand');
  debug = await getDebug();
  assert.equal(debug[0].expanded, true);
  const expandedBox = await page.locator('.tdc-block[data-tdc-block="true"]').nth(0).boundingBox();
  assert.ok(expandedBox && expandedBox.width >= 1390 && expandedBox.height >= 1790, 'expanded viewer should fill the viewport');
  assert.equal(await page.locator('body').evaluate((node) => node.classList.contains('tdc-has-expanded')), true);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350);
  debug = await getDebug();
  assert.equal(debug[0].expanded, false, 'Escape should exit expanded view');
  assert.equal(await page.locator('body').evaluate((node) => node.classList.contains('tdc-has-expanded')), false);

  // Unknown-key notice and error overlays.
  const noticesText = await page.locator('.tdc-block[data-tdc-block="true"]').nth(5).locator('.tdc-notices').innerText();
  assert.ok(noticesText.includes('unknown key "mystery"'), 'unknown key notice should be visible');

  const errorTexts = await page.locator('.tdc-viewer[data-state="error"]').allInnerTexts();
  assert.ok(errorTexts[0].includes('Missing external resource'), 'broken glTF should list missing external resources');
  assert.ok(errorTexts[1].includes('No Joplin attachment matches'), 'missing attachment should show a resource error');

  const invalidText = await page.locator('.tdc-block--invalid .tdc-config-error').innerText();
  assert.ok(invalidText.includes('height must be between 80 and 4000'), 'invalid configuration should render an error card');

  // The animation and model badges should be populated.
  assert.equal(await page.locator('.tdc-block[data-tdc-block="true"]').nth(0).locator('.tdc-badge--format').innerText(), 'GLB');
  assert.ok((await page.locator('.tdc-block[data-tdc-block="true"]').nth(0).locator('.tdc-badge--meta').innerText()).includes('triangles'));

  // ------------------------------------------------------------------ v1.1 formats + export
  const formatsPage = await browserContext.newPage();
  formatsPage.on('pageerror', (error) => pageErrors.push(error.message));
  formatsPage.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await formatsPage.setViewportSize({ width: 1400, height: 1000 });
  await formatsPage.goto(`${baseUrl}/formats`, { waitUntil: 'load' });
  await formatsPage.waitForFunction(
    () => document.querySelectorAll('.tdc-viewer[data-state="ready"]').length === 5,
    null,
    { timeout: 90000 },
  );
  await formatsPage.waitForTimeout(500);
  const formatDetails = await formatsPage.evaluate(() => Array.from(document.querySelectorAll('.tdc-block[data-tdc-block]')).map((block) => ({
    title: block.querySelector('.tdc-title')?.textContent,
    badge: block.querySelector('.tdc-badge--format')?.textContent,
    meta: block.querySelector('.tdc-badge--meta')?.textContent,
    state: block.querySelector('.tdc-viewer')?.getAttribute('data-state'),
    hasCanvas: !!block.querySelector('canvas.tdc-canvas'),
  })));
  assert.deepEqual(formatDetails.map((f) => f.badge).sort(), ['3MF', 'OBJ', 'PLY', 'PLY', 'PLY']);
  for (const detail of formatDetails) {
    assert.equal(detail.state, 'ready');
    assert.equal(detail.hasCanvas, true);
  }
  assert.ok(formatDetails.find((f) => f.title === 'PLY Point Cloud')?.meta.includes('64 points'));
  await formatsPage.screenshot({ path: path.join(artifactsDir, 'v11-formats.png'), fullPage: true });

  // Verify the viewer's "Download original model file" button delegates to the
  // plugin main process with the right resource reference (no blob: navigation).
  await formatsPage.locator('.tdc-block[data-tdc-block]').nth(0).locator('[data-tdc-action="download"]').click();
  await formatsPage.waitForFunction(() => (window.__TDC_EXPORT_REQUESTS__ || []).length === 1, null, { timeout: 20000 });
  const exportRequest = await formatsPage.evaluate(() => window.__TDC_EXPORT_REQUESTS__[0]);
  assert.equal(exportRequest.src, 'fixtures/painted.obj');
  const originalObj = await fs.readFile(path.join(fixturesDir, 'painted.obj'), 'utf8');
  assert.equal(Buffer.from(exportRequest.bytes).toString('utf8'), originalObj, 'export must request the exact original attachment');
  assert.equal((await formatsPage.locator('.tdc-notices').allInnerTexts()).filter(Boolean).length, 0);
  assert.equal(await formatsPage.locator('.tdc-block[data-tdc-block]').nth(1).locator('[data-tdc-action="download"]').isVisible(), true);
  await formatsPage.close();

  // --------------------------------------------------------------- dark theme
  const darkPage = await browserContext.newPage();
  darkPage.on('pageerror', (error) => pageErrors.push(error.message));
  await darkPage.goto(`${baseUrl}/dark`, { waitUntil: 'load' });
  await darkPage.waitForFunction(() => document.querySelector('.tdc-viewer')?.getAttribute('data-state') === 'ready', null, { timeout: 60000 });
  await darkPage.waitForTimeout(400);
  const darkColors = await darkPage.evaluate(() => {
    const block = document.querySelector('.tdc-block');
    return {
      expandBg: block?.style.getPropertyValue('--tdc-expand-bg'),
      fg: block?.style.getPropertyValue('--tdc-fg'),
    };
  });
  assert.equal(darkColors.fg, 'rgb(226, 232, 240)', 'dark theme foreground should be picked up from computed body color');
  assert.equal(darkColors.expandBg, 'rgb(29, 31, 36)', 'dark theme background should be picked up from computed body color');
  await darkPage.screenshot({ path: path.join(artifactsDir, 'dark-theme.png') });
  await darkPage.close();

  // --------------------------------------------------------------------- demo
  const demoPage = await browserContext.newPage();
  demoPage.on('pageerror', (error) => pageErrors.push(error.message));
  await demoPage.goto(`${baseUrl}/demo`, { waitUntil: 'load' });
  await demoPage.setViewportSize({ width: 1320, height: 780 });
  await demoPage.waitForFunction(() => document.querySelectorAll('.tdc-viewer[data-state="ready"]').length === 3, null, { timeout: 90000 });
  await demoPage.waitForTimeout(1200);
  await demoPage.screenshot({ path: path.join(artifactsDir, 'demo-light.png'), fullPage: true });
  await demoPage.close();

  // ----------------------------------------------------------------- eviction
  const evictionPage = await browserContext.newPage();
  evictionPage.on('pageerror', (error) => pageErrors.push(error.message));
  await evictionPage.setViewportSize({ width: 1100, height: 620 });
  await evictionPage.goto(`${baseUrl}/eviction`, { waitUntil: 'load' });
  await evictionPage.waitForFunction(() => document.querySelectorAll('.tdc-viewer[data-state="ready"]').length >= 2, null, { timeout: 90000 });
  await evictionPage.waitForTimeout(500);
  let evictionDebug = await evictionPage.evaluate(() => window.__tdcDebug.list());
  assert.ok(evictionDebug.filter((item) => item.state === 'ready').length <= 2, 'no more than two live viewers should exist');
  assert.ok(evictionDebug[0].state === 'ready' && evictionDebug[1].state === 'ready', 'the first two viewers should load at the top');

  await evictionPage.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await evictionPage.waitForFunction(() => {
    const list = window.__tdcDebug.list();
    return list[2].state === 'ready' && list[3].state === 'ready';
  }, null, { timeout: 90000 });
  await evictionPage.waitForTimeout(400);
  evictionDebug = await evictionPage.evaluate(() => window.__tdcDebug.list());
  assert.equal(evictionDebug[0].state, 'dormant', 'the oldest viewer should release its context when evicted');
  assert.equal(evictionDebug[1].state, 'dormant');
  assert.equal(evictionDebug[2].state, 'ready');
  assert.equal(evictionDebug[3].state, 'ready');
  assert.ok(evictionDebug[2].liveViewers <= 2);
  assert.ok((await evictionPage.locator('.tdc-block[data-tdc-block="true"]').nth(0).locator('.tdc-dormant').innerText()).includes('Reload 3D view'));

  // Reloading a dormant viewer from its overlay should evict one of the newer ones.
  await evictionPage.locator('.tdc-block[data-tdc-block="true"]').nth(0).locator('.tdc-dormant .tdc-retry').click();
  await evictionPage.waitForFunction(() => window.__tdcDebug.list()[0].state === 'ready', null, { timeout: 90000 });
  await evictionPage.waitForTimeout(400);
  evictionDebug = await evictionPage.evaluate(() => window.__tdcDebug.list());
  assert.equal(evictionDebug[0].state, 'ready');
  assert.ok(evictionDebug.filter((item) => item.state === 'ready').length <= 2, 'manual reload should keep the live-view cap');
  await evictionPage.close();

  assert.deepEqual(pageErrors, [], `unexpected page errors: ${pageErrors.join('\n')}`);
  // The deliberately broken glTF makes three.js log its failed texture load;
  // the viewer itself turns the missing files into an error overlay.
  const unexpectedConsoleErrors = consoleErrors.filter((message) => !message.includes("THREE.GLTFLoader: Couldn't load texture missing.png"));
  assert.deepEqual(unexpectedConsoleErrors, [], `unexpected console errors: ${unexpectedConsoleErrors.join('\n')}`);

  console.log('E2E passed:');
  console.log(`  functional screenshot: ${path.relative(root, functionalScreenshot)}`);
  console.log('  formats: GLB, glTF (external .bin + texture), inline glTF, ASCII/binary STL, OBJ+MTL, ASCII/binary PLY, PLY point cloud, 3MF');
  console.log('  export: viewer download button delegates to main process with exact resource bytes');
  console.log('  interactions: orbit, zoom, fit, wireframe, grid, auto-rotate, play/pause, expand/Escape');
  console.log('  errors/warnings: invalid config, missing attachment, missing external files, unknown key');
  console.log('  lifecycle: live-view eviction and manual reload');
  console.log(`  canvas pixels: ${pixelStats.uniqueColors} unique colours, stdDev ${pixelStats.stdDev.toFixed(2)}`);
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
