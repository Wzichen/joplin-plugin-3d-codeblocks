import { escapeHtml, jsonForScript, escapeAttr } from './html';
import {
  DEFAULT_VIEW,
  parseViewSpec,
  serializeViewSpec,
  type ViewSpec,
} from './viewSpec';
import {
  parseMarkdownLink,
  titleWithoutExtension,
  unquote,
} from './uri';

export interface Block3DConfig {
  src: string;
  title: string;
  height: number | null;
  view: ViewSpec | null;
  color: string | null;
  grid: boolean | null;
  wireframe: boolean | null;
  autorotate: boolean | null;
  animation: boolean | null;
  errors: string[];
  warnings: string[];
}

export interface InlineGltfConfig {
  json: string;
  errors: string[];
  warnings: string[];
}

export function defaultBlock3DConfig(): Block3DConfig {
  return {
    src: '',
    title: '',
    height: null,
    view: null,
    color: null,
    grid: null,
    wireframe: null,
    autorotate: null,
    animation: null,
    errors: [],
    warnings: [],
  };
}

function parseBoolean(raw: string): boolean | null {
  const value = raw.trim().toLowerCase();
  if (['true', 'yes', 'on', '1'].includes(value)) return true;
  if (['false', 'no', 'off', '0'].includes(value)) return false;
  return null;
}

function cleanSource(raw: string): { src: string; linkLabel: string } {
  let value = unquote(raw);
  const link = parseMarkdownLink(value);
  let linkLabel = '';
  if (link) {
    value = link.href;
    linkLabel = link.label;
  }
  return { src: value.trim(), linkLabel: linkLabel.trim() };
}

function looksLikeBareSource(line: string): boolean {
  return /^(https?:\/\/|:\/|joplin:\/\/|resource:|res:\/|\[[^\]]*\]\()/i.test(line);
}

/**
 * Parse the key/value syntax used by the Obsidian 3D Codeblocks `3d` block.
 * A single line without a key is accepted as the file reference.
 */
export function parse3DBlock(source: string): Block3DConfig {
  const config = defaultBlock3DConfig();
  let explicitTitle = false;
  let linkTitle = '';
  let bareLineSeen = false;

  const lines = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');

  lines.forEach((rawLine, index) => {
    const lineNumber = index + 1;
    const line = rawLine.trim();
    if (!line) return;
    if (line.startsWith('#')) return;

    const keyMatch = !looksLikeBareSource(line)
      ? line.match(/^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/)
      : null;

    if (!keyMatch) {
      if (!config.src && !bareLineSeen) {
        bareLineSeen = true;
        const cleaned = cleanSource(line);
        if (cleaned.src) {
          config.src = cleaned.src;
          linkTitle = cleaned.linkLabel;
        } else {
          config.errors.push(`Line ${lineNumber}: the model reference is empty.`);
        }
      } else {
        config.warnings.push(`Line ${lineNumber}: ignored unrecognised text "${line}".`);
      }
      return;
    }

    const key = keyMatch[1].toLowerCase();
    const rawValue = keyMatch[2].trim();
    const value = unquote(rawValue);

    switch (key) {
      case 'file':
      case 'src': {
        if (!value) {
          config.errors.push(`Line ${lineNumber}: "${key}:" needs a model reference.`);
          break;
        }
        const cleaned = cleanSource(rawValue);
        config.src = cleaned.src;
        linkTitle = cleaned.linkLabel;
        break;
      }
      case 'height': {
        if (!/^\d+$/.test(value)) {
          config.errors.push(`Line ${lineNumber}: height must be a positive integer in pixels (got "${rawValue}").`);
          break;
        }
        const height = Number(value);
        if (height < 80 || height > 4000) {
          config.errors.push(`Line ${lineNumber}: height must be between 80 and 4000 pixels (got ${height}).`);
          break;
        }
        config.height = height;
        break;
      }
      case 'title': {
        explicitTitle = true;
        config.title = value;
        break;
      }
      case 'view': {
        const parsed = parseViewSpec(rawValue);
        config.view = parsed.view;
        if (parsed.error) config.errors.push(`Line ${lineNumber}: ${parsed.error}`);
        break;
      }
      case 'color': {
        if (!/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) {
          config.warnings.push(`Line ${lineNumber}: invalid color "${rawValue}" — use #rgb, #rrggbb or #rrggbbaa. Using the default color.`);
          break;
        }
        config.color = value;
        break;
      }
      case 'grid':
      case 'wireframe':
      case 'autorotate':
      case 'auto-rotate':
      case 'animation':
      case 'autoplay': {
        const bool = parseBoolean(rawValue);
        if (bool === null) {
          config.warnings.push(`Line ${lineNumber}: "${key}" expects true or false (got "${rawValue}"); ignored.`);
          break;
        }
        if (key === 'grid') config.grid = bool;
        else if (key === 'wireframe') config.wireframe = bool;
        else if (key === 'autorotate' || key === 'auto-rotate') config.autorotate = bool;
        else config.animation = bool;
        break;
      }
      default:
        config.warnings.push(`Line ${lineNumber}: unknown key "${keyMatch[1]}"; ignored.`);
    }
  });

  if (!config.src) {
    config.errors.push('Missing "file:". Add a Joplin resource link, for example "file: :/0123456789abcdef0123456789abcdef".');
  }
  if (!explicitTitle && linkTitle) {
    config.title = linkTitle;
  }

  return config;
}

export interface ResolvedBlockOptions {
  height: number;
  view: string;
  color: string;
  grid: boolean;
  wireframe: boolean;
  autorotate: boolean;
  animation: boolean;
  maxLiveViews: number;
}

export interface RendererSettings {
  defaultHeight: number;
  defaultView: string;
  defaultStlColor: string;
  showGrid: boolean;
  autoRotate: boolean;
  autoplayAnimations: boolean;
  maxLiveViews: number;
}

export function resolveBlockOptions(config: Block3DConfig, settings: RendererSettings): ResolvedBlockOptions {
  let view = config.view;
  if (!view) {
    const parsed = parseViewSpec(settings.defaultView);
    view = parsed.error ? DEFAULT_VIEW : parsed.view;
  }

  const height = config.height ?? clampInteger(settings.defaultHeight, 80, 4000, 400);
  return {
    height,
    view: serializeViewSpec(view),
    color: config.color ?? (settings.defaultStlColor || ''),
    grid: config.grid ?? settings.showGrid,
    wireframe: config.wireframe ?? false,
    autorotate: config.autorotate ?? settings.autoRotate,
    animation: config.animation ?? settings.autoplayAnimations,
    maxLiveViews: clampInteger(settings.maxLiveViews, 1, 12, 6),
  };
}

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

export function render3DBlockHtml(
  tokenInfo: string,
  source: string,
  settings: RendererSettings,
): string {
  const config = parse3DBlock(source);
  const sourceMarkup = `
    <pre
      class="joplin-source"
      hidden
      data-joplin-language="3d"
      data-joplin-source-open="\`\`\`3d&#10;"
      data-joplin-source-close="&#10;\`\`\`&#10;"
    >${escapeHtml(source)}</pre>`;

  if (config.errors.length > 0) {
    const items = config.errors.concat(config.warnings).map((item) => `<li>${escapeHtml(item)}</li>`).join('');
    return `
      <div class="tdc-block tdc-block--invalid joplin-editable" data-tdc-invalid="true" data-tdc-language="${escapeAttr(tokenInfo)}">
        ${sourceMarkup}
        <div class="tdc-config-error" role="alert">
          <strong>3D block needs attention</strong>
          <ul>${items}</ul>
        </div>
      </div>`;
  }

  const options = resolveBlockOptions(config, settings);
  const title = config.title || '3D model';
  return `
    <div
      class="tdc-block joplin-editable"
      data-tdc-block="true"
      data-tdc-kind="file"
      data-tdc-src="${escapeAttr(config.src)}"
      data-tdc-title="${escapeAttr(config.title)}"
      data-tdc-height="${options.height}"
      data-tdc-view="${escapeAttr(options.view)}"
      data-tdc-color="${escapeAttr(options.color)}"
      data-tdc-grid="${options.grid}"
      data-tdc-wireframe="${options.wireframe}"
      data-tdc-autorotate="${options.autorotate}"
      data-tdc-animation="${options.animation}"
      data-tdc-max-live="${options.maxLiveViews}"
      data-tdc-warnings="${escapeAttr(jsonForScript(config.warnings))}"
      aria-label="${escapeAttr(`3D model viewer: ${title}`)}"
    >
      ${sourceMarkup}
      <div class="tdc-mount" style="height:${options.height}px" data-tdc-mount="true">
        <div class="tdc-placeholder">Preparing 3D viewer…</div>
      </div>
    </div>`;
}

export function renderInlineGltfHtml(
  source: string,
  settings: RendererSettings,
): string {
  const errors: string[] = [];
  const warnings: string[] = [];
  const json = source.replace(/^\uFEFF/, '').trim();

  if (!json) {
    errors.push('This gltf block is empty. Paste a glTF JSON document between the fences.');
  } else {
    try {
      const parsed = JSON.parse(json);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        errors.push('A gltf block must contain a JSON object.');
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`The glTF JSON could not be parsed: ${message}`);
    }
  }

  const config = defaultBlock3DConfig();
  const options = resolveBlockOptions(config, settings);
  const sourceMarkup = `
    <pre
      class="joplin-source"
      hidden
      data-joplin-language="gltf"
      data-joplin-source-open="\`\`\`gltf&#10;"
      data-joplin-source-close="&#10;\`\`\`&#10;"
    >${escapeHtml(source)}</pre>`;

  if (errors.length > 0) {
    const items = errors.concat(warnings).map((item) => `<li>${escapeHtml(item)}</li>`).join('');
    return `
      <div class="tdc-block tdc-block--invalid joplin-editable" data-tdc-invalid="true" data-tdc-language="gltf">
        ${sourceMarkup}
        <div class="tdc-config-error" role="alert">
          <strong>Inline glTF needs attention</strong>
          <ul>${items}</ul>
        </div>
      </div>`;
  }

  return `
    <div
      class="tdc-block joplin-editable"
      data-tdc-block="true"
      data-tdc-kind="gltf"
      data-tdc-title=""
      data-tdc-height="${options.height}"
      data-tdc-view="${escapeAttr(options.view)}"
      data-tdc-color="${escapeAttr(options.color)}"
      data-tdc-grid="${options.grid}"
      data-tdc-wireframe="${options.wireframe}"
      data-tdc-autorotate="${options.autorotate}"
      data-tdc-animation="${options.animation}"
      data-tdc-max-live="${options.maxLiveViews}"
      data-tdc-warnings="${escapeAttr(jsonForScript(warnings))}"
      aria-label="Inline glTF model viewer"
    >
      ${sourceMarkup}
      <div class="tdc-mount" style="height:${options.height}px" data-tdc-mount="true">
        <div class="tdc-placeholder">Preparing 3D viewer…</div>
      </div>
      <script type="application/json" data-tdc-gltf="true">${json.replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}</script>
    </div>`;
}

export function buildInsertBlock(options: {
  resourceId: string;
  title?: string;
  height?: number | null;
  view?: string | null;
  grid?: boolean | null;
  autorotate?: boolean | null;
}): string {
  const lines = ['```3d', `file: :/${options.resourceId}`];
  const title = (options.title ?? '').trim();
  if (title) lines.push(`title: ${title}`);
  if (options.height) lines.push(`height: ${Math.round(options.height)}`);
  const view = (options.view ?? '').trim();
  if (view) lines.push(`view: ${view}`);
  if (options.grid === true) lines.push('grid: true');
  if (options.autorotate === true) lines.push('autorotate: true');
  lines.push('```');
  return lines.join('\n');
}

export function defaultTitleForResource(resourceTitle: string): string {
  return titleWithoutExtension(resourceTitle);
}
