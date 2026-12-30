export const RESOURCE_ID_PATTERN = /^[0-9a-f]{32}$/i;

export function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1).trim();
    }
  }
  return trimmed;
}

export function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

export interface MarkdownLink {
  label: string;
  href: string;
}

/**
 * Parse the simple Markdown links Joplin inserts for resources, for example
 * `[model.glb](:/0123456789abcdef0123456789abcdef)`.
 */
export function parseMarkdownLink(value: string): MarkdownLink | null {
  const trimmed = value.trim();
  const match = trimmed.match(/^\[([^\]]*)\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)$/);
  if (!match) return null;
  let href = match[2].trim();
  if (href.startsWith('<') && href.endsWith('>')) href = href.slice(1, -1).trim();
  return { label: match[1].trim(), href };
}

/**
 * Return the resource id when the value is a Joplin resource reference.
 * Accepted forms: `:/id`, `joplin://id`, `resource:id`, and a bare 32-char id.
 */
export function parseResourceReference(value: string): string | null {
  let raw = unquote(value);
  const link = parseMarkdownLink(raw);
  if (link) raw = link.href;

  const candidates = [
    raw.match(/^:\/([0-9a-f]{32})$/i),
    raw.match(/^joplin:\/\/([0-9a-f]{32})$/i),
    raw.match(/^resource:([0-9a-f]{32})$/i),
    raw.match(/^res:\/([0-9a-f]{32})$/i),
    raw.match(/^([0-9a-f]{32})$/i),
  ];
  for (const candidate of candidates) {
    if (candidate) return candidate[1].toLowerCase();
  }
  return null;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function basename(value: string): string {
  const normalized = value.replace(/\\/g, '/').replace(/\/+$/, '');
  const index = normalized.lastIndexOf('/');
  return index >= 0 ? normalized.slice(index + 1) : normalized;
}

/**
 * Resource titles in Joplin are flat file names, so a relative glTF URI such
 * as `textures/albedo.png` is matched against the basename as a fallback.
 */
export function uriTitleCandidates(uri: string): string[] {
  const rawWithoutQuery = uri.trim().replace(/\\/g, '/').replace(/[?#].*$/, '');
  let value = rawWithoutQuery;
  value = safeDecode(value);
  value = value.replace(/^\.\//, '').replace(/^\/+/, '');

  const output: string[] = [];
  const add = (candidate: string) => {
    const cleaned = candidate.trim();
    if (cleaned && !output.includes(cleaned)) output.push(cleaned);
  };
  add(value);
  add(basename(value));
  // Also try the raw value in case a percent sign was literal.
  add(rawWithoutQuery.replace(/^\.\//, '').replace(/^\/+/, ''));
  add(basename(rawWithoutQuery));
  return output;
}

export function extensionOf(name: string): string {
  const cleaned = name.trim().replace(/[?#].*$/, '');
  const base = basename(cleaned);
  const index = base.lastIndexOf('.');
  if (index <= 0 || index === base.length - 1) return '';
  return base.slice(index + 1).toLowerCase();
}

export const SUPPORTED_MODEL_EXTENSIONS = ['glb', 'gltf', 'stl', 'obj', 'ply', '3mf'] as const;

export function isModelExtension(extension: string): boolean {
  return (SUPPORTED_MODEL_EXTENSIONS as readonly string[]).includes(extension.toLowerCase());
}

export function titleWithoutExtension(name: string): string {
  const base = basename(name);
  const index = base.lastIndexOf('.');
  return index > 0 ? base.slice(0, index) : base;
}

const MIME_BY_EXTENSION: Record<string, string> = {
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  stl: 'model/stl',
  obj: 'text/plain',
  mtl: 'text/plain',
  ply: 'application/octet-stream',
  '3mf': 'model/3mf',
  bin: 'application/octet-stream',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  ktx2: 'image/ktx2',
  basis: 'application/octet-stream',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  json: 'application/json',
};

export function mimeForName(name: string, fallback = 'application/octet-stream'): string {
  return MIME_BY_EXTENSION[extensionOf(name)] ?? fallback;
}
