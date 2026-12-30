import fs from 'node:fs/promises';
import path from 'node:path';
import type { JoplinApi, ResourceEntity } from '../api';
import { buildInsertBlock, defaultTitleForResource } from '../shared/blockConfig';
import { escapeAttr, escapeHtml, formatBytes } from '../shared/html';
import { VIEW_PRESETS } from '../shared/viewSpec';
import {
  basename,
  extensionOf,
  isModelExtension,
  parseResourceReference,
  titleWithoutExtension,
} from '../shared/uri';
import { prepareGltfImport } from './importModel';
import { ResourceService } from './resourceLoader';

const INSERT_DIALOG_ID = 'tdc-insert-dialog';
let insertDialogHandle: string | null = null;
const EXPORT_DIALOG_ID = 'tdc-export-dialog';
let exportDialogHandle: string | null = null;

function sanitizeFileName(name: string, fallback: string): string {
  const cleaned = basename(name)
    .replace(/[<>:"|?*\x00-\x1f]/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .trim();
  return cleaned.slice(0, 180) || fallback;
}

async function uniqueOutputPath(directory: string, fileName: string): Promise<string> {
  const extIndex = fileName.lastIndexOf('.');
  const stem = extIndex > 0 ? fileName.slice(0, extIndex) : fileName;
  const ext = extIndex > 0 ? fileName.slice(extIndex) : '';
  for (let index = 0; index < 100; index += 1) {
    const candidate = path.join(directory, index === 0 ? fileName : `${stem} (${index})${ext}`);
    try {
      await fs.access(candidate);
    } catch {
      return candidate;
    }
  }
  throw new Error('Could not find an unused filename in the selected folder.');
}

function exportDialogHtml(resources: ResourceEntity[]): string {
  const options = resources.map((resource) => {
    const title = String(resource.title ?? 'Untitled');
    const extension = (extensionOf(title) || String(resource.file_extension ?? '')).toUpperCase();
    const size = typeof resource.size === 'number' ? ` — ${formatBytes(resource.size)}` : '';
    return `<option value="${escapeAttr(resource.id)}">${escapeHtml(`${title}${extension ? ` (${extension})` : ''}${size}`)}</option>`;
  }).join('');

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0;
      padding: 16px 18px 6px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 14px;
      line-height: 1.45;
      color: var(--joplin-color, #202124);
      background: var(--joplin-background-color, transparent);
    }
    h2 { margin: 0 0 4px; font-size: 18px; font-weight: 650; }
    p.help { margin: 0 0 14px; opacity: .72; font-size: 12.5px; }
    label { display: block; margin: 0 0 11px; font-weight: 600; }
    select, input[type="text"] {
      box-sizing: border-box;
      display: block;
      width: 100%;
      margin-top: 5px;
      padding: 7px 9px;
      border: 1px solid rgba(127,127,127,.42);
      border-radius: 6px;
      font: inherit;
      color: inherit;
      background: var(--joplin-background-color2, rgba(127,127,127,.08));
    }
    input[type="text"] { font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; }
  </style>
</head>
<body>
  <form name="exportModel">
    <h2>Export original model file</h2>
    <p class="help">Saves the untouched Joplin attachment (exact bytes) to a folder on your computer.</p>
    <label>Model attachment
      <select name="resource" required>${options}</select>
    </label>
    <label>Or paste a resource ID (optional, overrides the selection)
      <input name="resourceId" type="text" maxlength="64" placeholder=":/0123456789abcdef0123456789abcdef">
    </label>
  </form>
</body>
</html>`;
}

function dialogHtml(resources: ResourceEntity[], defaults: { height: number; view: string }): string {
  const options = resources.map((resource) => {
    const title = String(resource.title ?? 'Untitled');
    const extension = (extensionOf(title) || String(resource.file_extension ?? '')).toUpperCase();
    const size = typeof resource.size === 'number' ? ` — ${formatBytes(resource.size)}` : '';
    return `<option value="${escapeAttr(resource.id)}">${escapeHtml(`${title}${extension ? ` (${extension})` : ''}${size}`)}</option>`;
  }).join('');

  const viewOptions = VIEW_PRESETS.map((preset) => {
    const labels: Record<string, string> = {
      iso: 'Isometric',
      front: 'Front',
      back: 'Back',
      left: 'Left',
      right: 'Right',
      top: 'Top',
      bottom: 'Bottom',
    };
    return `<option value="${preset}"${preset === defaults.view ? ' selected' : ''}>${labels[preset] ?? preset}</option>`;
  }).join('');

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0;
      padding: 16px 18px 6px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 14px;
      line-height: 1.45;
      color: var(--joplin-color, #202124);
      background: var(--joplin-background-color, transparent);
    }
    h2 { margin: 0 0 4px; font-size: 18px; font-weight: 650; }
    p.help { margin: 0 0 14px; opacity: .72; font-size: 12.5px; }
    label { display: block; margin: 0 0 11px; font-weight: 600; }
    input[type="text"], input[type="number"], select {
      box-sizing: border-box;
      display: block;
      width: 100%;
      margin-top: 5px;
      padding: 7px 9px;
      border: 1px solid rgba(127,127,127,.42);
      border-radius: 6px;
      font: inherit;
      color: inherit;
      background: var(--joplin-background-color2, rgba(127,127,127,.08));
    }
    .row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .checks { display: flex; gap: 18px; margin: 2px 0 4px; }
    .checks label { display: flex; align-items: center; gap: 6px; margin: 0; font-weight: 500; }
    .checks input { margin: 0; }
  </style>
</head>
<body>
  <form name="insertModel">
    <h2>Insert a 3D model block</h2>
    <p class="help">The block references the Joplin attachment by its resource id, so the note stays in sync if the attachment is updated.</p>
    <label>Model attachment
      <select name="resource" required>${options}</select>
    </label>
    <label>Title (optional)
      <input name="title" type="text" maxlength="200" placeholder="Uses the attachment name when empty">
    </label>
    <div class="row">
      <label>Height in pixels
        <input name="height" type="number" min="80" max="4000" step="10" value="${escapeAttr(defaults.height)}">
      </label>
      <label>Initial view
        <select name="view">${viewOptions}</select>
      </label>
    </div>
    <div class="checks">
      <label><input name="grid" type="checkbox" value="true"> Show ground grid</label>
      <label><input name="autorotate" type="checkbox" value="true"> Auto-rotate</label>
    </div>
  </form>
</body>
</html>`;
}

function asBoolean(value: unknown): boolean {
  return value === true || value === 'true' || value === 'on' || value === '1';
}

async function insertAtCursor(api: JoplinApi, block: string): Promise<void> {
  await api.commands.execute('insertText', `\n${block}\n`);
}

async function insertBlockCommand(api: JoplinApi, service: ResourceService): Promise<void> {
  try {
    const noteIds = await api.workspace.selectedNoteIds();
    if (!noteIds || noteIds.length === 0) {
      await api.views.dialogs.showToast({ message: 'Open a note before inserting a 3D model block.', type: 'error' });
      return;
    }

    const resources = await service.listModelResources();
    if (resources.length === 0) {
      await api.views.dialogs.showMessageBox(
        'No GLB, glTF or STL attachments were found in Joplin.\n\nUse "3D Codeblocks: Import model file…" to attach a model, then run this command again.',
      );
      return;
    }

    const settings = await api.settings.values(['defaultHeight', 'defaultView']);
    const defaultHeight = Number(settings.defaultHeight);
    const height = Number.isFinite(defaultHeight) ? Math.min(4000, Math.max(80, Math.round(defaultHeight))) : 400;
    const defaultView = VIEW_PRESETS.includes(String(settings.defaultView) as any) ? String(settings.defaultView) : 'iso';

    if (!insertDialogHandle) {
      insertDialogHandle = await api.views.dialogs.create(INSERT_DIALOG_ID);
    }
    await api.views.dialogs.setHtml(insertDialogHandle, dialogHtml(resources, { height, view: defaultView }));
    await api.views.dialogs.setButtons(insertDialogHandle, [
      { id: 'ok', title: 'Insert block' },
      { id: 'cancel', title: 'Cancel' },
    ]);
    await api.views.dialogs.setFitToContent(insertDialogHandle, true);

    const result = await api.views.dialogs.open(insertDialogHandle);
    if (result.id !== 'ok') return;
    const form = extractDialogFields(result.formData);
    const resourceId = String(form.resource ?? '');
    const resource = resources.find((item) => item.id === resourceId);
    if (!resource) return;

    const parsedHeight = Number(form.height);
    const useHeight = Number.isFinite(parsedHeight) && parsedHeight >= 80 && parsedHeight <= 4000
      ? Math.round(parsedHeight)
      : null;
    const title = String(form.title ?? '').trim() || defaultTitleForResource(String(resource.title ?? ''));
    const view = VIEW_PRESETS.includes(String(form.view) as any) ? String(form.view) : null;

    const block = buildInsertBlock({
      resourceId,
      title,
      height: useHeight,
      view,
      grid: asBoolean(form.grid) ? true : null,
      autorotate: asBoolean(form.autorotate) ? true : null,
    });
    await insertAtCursor(api, block);
    await api.views.dialogs.showToast({ message: '3D model block inserted.', type: 'success' });
  } catch (error) {
    console.error('[3D Codeblocks] Insert block command failed:', error);
    const message = error instanceof Error ? error.message : String(error);
    await api.views.dialogs.showToast({ message: `Could not insert the 3D block: ${message}`, type: 'error' });
  }
}

async function importFileCommand(api: JoplinApi, service: ResourceService): Promise<void> {
  let preparedCleanup: (() => Promise<void>) | null = null;
  try {
    const noteIds = await api.workspace.selectedNoteIds();
    if (!noteIds || noteIds.length === 0) {
      await api.views.dialogs.showToast({ message: 'Open a note before importing a 3D model.', type: 'error' });
      return;
    }

    const selected = await api.views.dialogs.showOpenDialog({
      title: 'Import a 3D model',
      properties: ['openFile'],
      filters: [{ name: '3D models (GLB, glTF, STL, OBJ, PLY, 3MF)', extensions: ['glb', 'gltf', 'stl', 'obj', 'ply', '3mf'] }],
    });
    if (!selected || selected.length === 0) return;
    const filePath = selected[0];
    const uploadTitle = basename(filePath);
    const extension = extensionOf(uploadTitle);
    if (!isModelExtension(extension)) {
      await api.views.dialogs.showMessageBox('Only .glb, .gltf, .stl, .obj, .ply and .3mf files can be imported.');
      return;
    }

    const settings = await service.getSettings();
    const maxBytes = settings.maxModelSizeMb * 1024 * 1024;
    let uploadPath = filePath;
    let warnings: string[] = [];
    let selfContained = false;

    if (extension === 'gltf') {
      const prepared = await prepareGltfImport(filePath, maxBytes);
      uploadPath = prepared.uploadPath;
      preparedCleanup = prepared.cleanup;
      warnings = prepared.warnings;
      selfContained = prepared.rewritten;
    } else {
      const stat = await fs.stat(filePath);
      if (stat.size > maxBytes) {
        throw new Error(`The file is ${(stat.size / (1024 * 1024)).toFixed(1)} MB, above the ${settings.maxModelSizeMb} MB limit.`);
      }
    }

    const created = await api.data.post(['resources'], null, { title: uploadTitle }, [{ path: uploadPath }]);
    if (!created || !created.id) throw new Error('Joplin did not return a resource id.');
    service.invalidateResourceIndex();

    const block = buildInsertBlock({
      resourceId: created.id,
      title: defaultTitleForResource(uploadTitle),
    });
    await insertAtCursor(api, block);

    if (warnings.length > 0) {
      await api.views.dialogs.showToast({
        message: `Imported "${uploadTitle}", but ${warnings.length} external file${warnings.length === 1 ? '' : 's'} could not be embedded. The viewer will list what is missing.`,
        type: 'info',
        duration: 7000,
      });
    } else {
      await api.views.dialogs.showToast({
        message: selfContained ? `Imported "${uploadTitle}" with its external files embedded.` : `Imported "${uploadTitle}" and inserted a 3D block.`,
        type: 'success',
      });
    }
  } catch (error) {
    console.error('[3D Codeblocks] Import command failed:', error);
    const message = error instanceof Error ? error.message : String(error);
    await api.views.dialogs.showToast({ message: `Could not import the model: ${message}`, type: 'error', duration: 7000 });
  } finally {
    if (preparedCleanup) await preparedCleanup();
  }
}

export interface ExportResult {
  ok: boolean;
  code?: string;
  error?: string;
  data?: { name: string; path: string; size: number };
}

/**
 * Writes the exact Joplin attachment bytes to a folder chosen by the user.
 * Shared by the palette command and the viewer's download button — saving via
 * the plugin's Node context avoids Electron/Windows treating `blob:` links as
 * external protocols inside the isolated note-viewer iframe.
 */
export async function exportResourceToFolder(
  api: JoplinApi,
  service: ResourceService,
  resourceId: string,
): Promise<ExportResult> {
  const folders = await api.views.dialogs.showOpenDialog({
    title: 'Choose where to save the original model file',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (!folders || folders.length === 0) {
    return { ok: false, code: 'CANCELLED', error: 'No folder was selected.' };
  }

  const name = sanitizeFileName(await service.resourceDisplayName(resourceId), `${resourceId}.bin`);
  const targetPath = await uniqueOutputPath(folders[0], name);
  const bytes = await service.readResourceBuffer(resourceId);
  await fs.writeFile(targetPath, bytes);
  await api.views.dialogs.showToast({
    message: `Exported original model to ${targetPath}`,
    type: 'success',
    duration: 6000,
  });
  return { ok: true, data: { name, path: targetPath, size: bytes.length } };
}

async function exportFileCommand(api: JoplinApi, service: ResourceService): Promise<void> {
  try {
    const resources = await service.listModelResources();
    if (resources.length === 0) {
      await api.views.dialogs.showMessageBox('No 3D model attachments were found in Joplin.');
      return;
    }

    if (!exportDialogHandle) {
      exportDialogHandle = await api.views.dialogs.create(EXPORT_DIALOG_ID);
    }
    await api.views.dialogs.setHtml(exportDialogHandle, exportDialogHtml(resources));
    await api.views.dialogs.setButtons(exportDialogHandle, [
      { id: 'ok', title: 'Choose folder…' },
      { id: 'cancel', title: 'Cancel' },
    ]);
    await api.views.dialogs.setFitToContent(exportDialogHandle, true);

    const result = await api.views.dialogs.open(exportDialogHandle);
    if (result.id !== 'ok') return;
    const form = extractDialogFields(result.formData);
    const pasted = String(form.resourceId ?? '').trim();
    const resourceId = (pasted ? parseResourceReference(pasted) : null) ?? String(form.resource ?? '');
    if (!resourceId) return;

    const exportResult = await exportResourceToFolder(api, service, resourceId);
    if (!exportResult.ok && exportResult.code !== 'CANCELLED' && exportResult.error) {
      await api.views.dialogs.showToast({ message: `Could not export the model: ${exportResult.error}`, type: 'error', duration: 7000 });
    }
  } catch (error) {
    console.error('[3D Codeblocks] Export command failed:', error);
    const message = error instanceof Error ? error.message : String(error);
    await api.views.dialogs.showToast({ message: `Could not export the model: ${message}`, type: 'error', duration: 7000 });
  }
}

export async function registerCommands(api: JoplinApi, service: ResourceService): Promise<void> {
  await api.commands.register({
    name: 'threeDCodeblocks.insertBlock',
    label: '3D Codeblocks: Insert model block',
    iconName: 'fas fa-cube',
    execute: async () => insertBlockCommand(api, service),
  });

  await api.commands.register({
    name: 'threeDCodeblocks.importFile',
    label: '3D Codeblocks: Import model file…',
    iconName: 'fas fa-file-import',
    execute: async () => importFileCommand(api, service),
  });

  await api.commands.register({
    name: 'threeDCodeblocks.exportFile',
    label: '3D Codeblocks: Export model file…',
    iconName: 'fas fa-file-export',
    execute: async () => exportFileCommand(api, service),
  });
}

/**
 * Joplin returns `formData` keyed by the form's `name` attribute (a form without
 * a name is keyed "null" in current Joplin builds). Accept both the named
 * group and a single-group object so it works across Joplin versions.
 */
export function extractDialogFields(formData: Record<string, any> | undefined): Record<string, any> {
  if (!formData || typeof formData !== 'object') return {};
  if (formData.insertModel && typeof formData.insertModel === 'object') {
    return formData.insertModel;
  }
  const values = Object.values(formData);
  if (values.length === 1 && values[0] && typeof values[0] === 'object') {
    return values[0] as Record<string, any>;
  }
  return formData;
}
