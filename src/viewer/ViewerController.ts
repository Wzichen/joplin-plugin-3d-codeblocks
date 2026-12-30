import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { parseViewSpec, type ViewSpec } from '../shared/viewSpec';
import { formatBytes } from '../shared/html';
import { ICONS } from './icons';
import {
  collectExternalUris,
  collectMtlTextureUris,
  disposeObject3D,
  friendlyLoadError,
  parseInlineGltf,
  parseModelFile,
  resolveModelKind,
  type ExternalResourceData,
  type ModelKind,
  type ParsedModel,
} from './modelLoaders';
import { getViewerTheme, type ViewerTheme } from './theme';

interface ExternalResponseItem {
  uri: string;
  ok: boolean;
  base64?: string;
  mime?: string;
  name?: string;
  error?: string;
}

declare global {
  interface Window {
    webviewApi?: {
      postMessage(contentScriptId: string, message: unknown): Promise<any>;
    };
    __TDC_E2E__?: boolean;
    __tdcDebug?: {
      list: () => unknown[];
    };
  }
}

// Joplin declares `webviewApi` as a top-level const in the note viewer, so it
// is a global lexical binding rather than a property on `window`. The test
// harness defines it on `window`; accept both shapes.
declare const webviewApi: { postMessage(contentScriptId: string, message: unknown): Promise<any> } | undefined;

const CONTENT_SCRIPT_ID = 'threeDCodeblock';
const liveViewers = new Set<ViewerController>();

type ViewerState = 'idle' | 'loading' | 'ready' | 'error' | 'dormant' | 'disposed';

interface ViewerConfig {
  kind: 'file' | 'gltf';
  src: string;
  title: string;
  height: number;
  view: ViewSpec;
  color: string;
  grid: boolean;
  wireframe: boolean;
  autorotate: boolean;
  animation: boolean;
  maxLiveViews: number;
  warnings: string[];
}

interface ModelFileData {
  name: string;
  extension: string;
  size: number;
  buffer: ArrayBuffer;
}

interface DebugInfo {
  state: ViewerState;
  kind: ModelKind | null;
  fileName: string;
  meshCount: number;
  triangleCount: number;
  pointCount: number;
  camera: [number, number, number] | null;
  target: [number, number, number] | null;
  distance: number | null;
  wireframe: boolean;
  grid: boolean;
  autoRotate: boolean;
  animationCount: number;
  playing: boolean;
  currentClip: number;
  liveViewers: number;
  renderCalls: number;
  renderedTriangles: number;
  visible: boolean;
  rafScheduled: boolean;
  needsFrame: boolean;
  expanded: boolean;
  notices: string[];
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function parseBooleanAttr(value: string | undefined): boolean {
  return value === 'true';
}

function parseWarnings(value: string | undefined): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.map((item) => String(item)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function getWebviewApi(): { postMessage(contentScriptId: string, message: unknown): Promise<any> } | undefined {
  if (typeof webviewApi !== 'undefined') return webviewApi;
  return window.webviewApi;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function presetAngles(preset: string): { azimuth: number; elevation: number } {
  switch (preset) {
    case 'front': return { azimuth: 0, elevation: 0 };
    case 'back': return { azimuth: 180, elevation: 0 };
    case 'left': return { azimuth: -90, elevation: 0 };
    case 'right': return { azimuth: 90, elevation: 0 };
    case 'top': return { azimuth: 0, elevation: 89.5 };
    case 'bottom': return { azimuth: 0, elevation: -89.5 };
    default: return { azimuth: 45, elevation: 35.264 };
  }
}

function fitDistanceFor(radius: number, fovDeg: number, aspect: number): number {
  const vertical = THREE.MathUtils.degToRad(fovDeg);
  const halfV = vertical / 2;
  const halfH = Math.atan(Math.tan(halfV) * Math.max(aspect, 0.05));
  return (radius / Math.sin(Math.max(0.02, Math.min(halfV, halfH)))) * 1.12;
}

export class ViewerController {
  private readonly block: HTMLElement;
  private readonly mount: HTMLElement;
  private readonly config: ViewerConfig;
  private readonly theme: ViewerTheme;
  private readonly viewerEl: HTMLDivElement;
  private readonly canvasHost: HTMLDivElement;
  private readonly titleEl: HTMLSpanElement;
  private readonly formatBadge: HTMLSpanElement;
  private readonly metaBadge: HTMLSpanElement;
  private readonly loadingEl: HTMLDivElement;
  private readonly loadingText: HTMLSpanElement;
  private readonly errorEl: HTMLDivElement;
  private readonly errorMessage: HTMLParagraphElement;
  private readonly errorDetails: HTMLUListElement;
  private readonly dormantEl: HTMLDivElement;
  private readonly dormantMessage: HTMLParagraphElement;
  private readonly noticesEl: HTMLDivElement;
  private readonly clipSelect: HTMLSelectElement;
  private readonly buttons: Record<string, HTMLButtonElement>;
  private readonly gltfScript: HTMLScriptElement | null;
  private readonly intersectionObserver: IntersectionObserver;
  private readonly resizeObserver: ResizeObserver;
  private readonly onKeyDown: (event: KeyboardEvent) => void;

  private state: ViewerState = 'idle';
  private visible = false;
  private expanded = false;
  private loading = false;
  private loadToken = 0;
  private parsed: ParsedModel | null = null;
  private modelWarnings: string[] = [];
  private runtimeWarnings: string[] = [];
  private fileName = '';
  private fileSize: number | null = null;
  private wireframe = false;

  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private controls: OrbitControls | null = null;
  private grid: THREE.GridHelper | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private actions: THREE.AnimationAction[] = [];
  private currentAction: THREE.AnimationAction | null = null;
  private currentClip = 0;
  private playing = false;
  private fitDistance = 1;
  private raf = 0;
  private ticking = false;
  private lastFrameTime = 0;
  private needsFrame = false;
  private disposingLive = false;

  constructor(block: HTMLElement) {
    this.block = block;
    const mount = block.querySelector<HTMLElement>('[data-tdc-mount]');
    if (!mount) throw new Error('3D block has no mount element.');
    this.mount = mount;
    this.gltfScript = block.querySelector<HTMLScriptElement>('script[data-tdc-gltf]');
    this.theme = getViewerTheme();

    const parsedView = parseViewSpec(block.dataset.tdcView || 'iso');
    const warnings = parseWarnings(block.dataset.tdcWarnings);
    if (parsedView.error) warnings.push(parsedView.error);
    this.config = {
      kind: block.dataset.tdcKind === 'gltf' ? 'gltf' : 'file',
      src: block.dataset.tdcSrc || '',
      title: block.dataset.tdcTitle || '',
      height: clampNumber(block.dataset.tdcHeight, 80, 4000, 400),
      view: parsedView.error ? { kind: 'preset', preset: 'iso' } : parsedView.view,
      color: block.dataset.tdcColor || '',
      grid: parseBooleanAttr(block.dataset.tdcGrid),
      wireframe: parseBooleanAttr(block.dataset.tdcWireframe),
      autorotate: parseBooleanAttr(block.dataset.tdcAutorotate),
      animation: parseBooleanAttr(block.dataset.tdcAnimation),
      maxLiveViews: clampNumber(block.dataset.tdcMaxLive, 1, 12, 6),
      warnings,
    };

    this.viewerEl = el('div', 'tdc-viewer');
    this.viewerEl.dataset.state = 'idle';
    this.viewerEl.setAttribute('role', 'region');
    this.viewerEl.setAttribute('aria-label', `3D model viewer: ${this.config.title || 'model'}`);

    this.canvasHost = el('div', 'tdc-canvas-host');
    this.canvasHost.dataset.tdcCanvasHost = 'true';

    const topbar = el('div', 'tdc-topbar');
    const heading = el('div', 'tdc-heading');
    this.titleEl = el('span', 'tdc-title');
    this.titleEl.textContent = this.config.title || '3D model';
    this.formatBadge = el('span', 'tdc-badge tdc-badge--format');
    this.formatBadge.textContent = this.config.kind === 'gltf' ? 'GLTF' : '3D';
    this.metaBadge = el('span', 'tdc-badge tdc-badge--meta');
    this.metaBadge.hidden = true;
    heading.append(this.titleEl, this.formatBadge);

    const toolbar = el('div', 'tdc-toolbar');
    toolbar.setAttribute('role', 'toolbar');
    toolbar.setAttribute('aria-label', '3D view controls');
    this.buttons = {
      fit: this.makeButton(toolbar, 'fit', ICONS.fit, 'Reset to initial view', () => this.resetView()),
      wireframe: this.makeButton(toolbar, 'wireframe', ICONS.wireframe, 'Toggle wireframe', () => this.setWireframe(!this.wireframe)),
      grid: this.makeButton(toolbar, 'grid', ICONS.grid, 'Toggle ground grid', () => this.setGrid(!(this.grid?.visible ?? false))),
      rotate: this.makeButton(toolbar, 'rotate', ICONS.rotate, 'Toggle auto-rotate', () => this.setAutoRotate(!(this.controls?.autoRotate ?? false))),
      play: this.makeButton(toolbar, 'play', ICONS.play, 'Play animation', () => this.togglePlay()),
      download: this.makeButton(toolbar, 'download', ICONS.download, 'Download original model file', () => this.downloadOriginal()),
      expand: this.makeButton(toolbar, 'expand', ICONS.expand, 'Expand viewer', () => this.toggleExpand()),
    };
    this.buttons.play.hidden = true;
    this.buttons.download.hidden = this.config.kind !== 'file';
    topbar.append(heading, toolbar);

    this.loadingEl = el('div', 'tdc-loading');
    this.loadingEl.setAttribute('role', 'status');
    this.loadingEl.setAttribute('aria-live', 'polite');
    const spinner = el('span', 'tdc-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    this.loadingText = el('span');
    this.loadingText.textContent = 'Loading model…';
    this.loadingEl.append(spinner, this.loadingText);
    this.loadingEl.hidden = true;

    this.errorEl = el('div', 'tdc-error');
    this.errorEl.setAttribute('role', 'alert');
    this.errorEl.hidden = true;
    const errorTitle = el('strong');
    errorTitle.textContent = 'Could not load this model';
    this.errorMessage = el('p');
    this.errorDetails = el('ul');
    const retry = el('button', 'tdc-retry');
    retry.type = 'button';
    retry.textContent = 'Try again';
    retry.addEventListener('click', () => this.retry());
    this.errorEl.append(errorTitle, this.errorMessage, this.errorDetails, retry);

    this.dormantEl = el('div', 'tdc-dormant');
    this.dormantEl.hidden = true;
    this.dormantMessage = el('p');
    this.dormantMessage.textContent = 'This 3D view was paused to free graphics memory.';
    const reload = el('button', 'tdc-retry');
    reload.type = 'button';
    reload.textContent = 'Reload 3D view';
    reload.addEventListener('click', () => this.reloadDormant());
    this.dormantEl.append(this.dormantMessage, reload);

    const hint = el('div', 'tdc-hint');
    hint.textContent = 'Drag to orbit · Scroll to zoom · Right-drag to pan · Double-click to reset';
    const bottom = el('div', 'tdc-bottom');
    this.clipSelect = el('select', 'tdc-clip-select');
    this.clipSelect.setAttribute('aria-label', 'Animation clip');
    this.clipSelect.hidden = true;
    this.clipSelect.addEventListener('change', () => this.playClip(Number(this.clipSelect.value)));
    const bottomRight = el('div', 'tdc-bottom-right');
    bottomRight.append(this.metaBadge, this.clipSelect);
    bottom.append(hint, bottomRight);

    this.viewerEl.append(this.canvasHost, topbar, this.loadingEl, this.errorEl, this.dormantEl, bottom);
    this.mount.replaceChildren(this.viewerEl);

    this.noticesEl = el('div', 'tdc-notices');
    this.noticesEl.setAttribute('role', 'status');
    this.noticesEl.hidden = true;
    this.mount.insertAdjacentElement('afterend', this.noticesEl);

    this.block.style.setProperty('--tdc-expand-bg', this.theme.background);
    this.block.style.setProperty('--tdc-fg', this.theme.foreground);

    this.wireframe = this.config.wireframe;
    this.buttons.wireframe.setAttribute('aria-pressed', String(this.wireframe));
    this.buttons.grid.setAttribute('aria-pressed', String(this.config.grid));
    this.buttons.rotate.setAttribute('aria-pressed', String(this.config.autorotate));
    this.buttons.expand.setAttribute('aria-pressed', 'false');
    this.canvasHost.addEventListener('dblclick', (event) => {
      if ((event.target as HTMLElement)?.tagName === 'CANVAS' && this.state === 'ready') this.resetView();
    });

    this.onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && this.expanded) {
        event.preventDefault();
        this.toggleExpand();
      }
    };
    document.addEventListener('keydown', this.onKeyDown);

    this.intersectionObserver = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      this.visible = entry.isIntersecting;
      if (this.visible) this.activate();
      else this.stopLoop();
    }, { rootMargin: '260px 0px' });
    this.intersectionObserver.observe(this.block);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.canvasHost);
    this.renderNotices();
    this.syncButtons();
  }

  public debugInfo(): DebugInfo {
    const cameraPos = this.camera?.position;
    const target = this.controls?.target;
    return {
      state: this.state,
      kind: this.parsed?.kind ?? null,
      fileName: this.fileName,
      meshCount: this.parsed?.meshCount ?? 0,
      triangleCount: this.parsed?.triangleCount ?? 0,
      pointCount: this.parsed?.pointCount ?? 0,
      camera: cameraPos ? [cameraPos.x, cameraPos.y, cameraPos.z] : null,
      target: target ? [target.x, target.y, target.z] : null,
      distance: cameraPos && target ? cameraPos.distanceTo(target) : null,
      wireframe: this.wireframe,
      grid: this.grid?.visible ?? false,
      autoRotate: this.controls?.autoRotate ?? false,
      animationCount: this.parsed?.animations.length ?? 0,
      playing: this.playing,
      currentClip: this.currentClip,
      liveViewers: liveViewers.size,
      renderCalls: this.renderer?.info.render.calls ?? 0,
      renderedTriangles: this.renderer?.info.render.triangles ?? 0,
      visible: this.visible,
      rafScheduled: this.raf !== 0,
      needsFrame: this.needsFrame,
      expanded: this.expanded,
      notices: this.currentNotices(),
    };
  }

  public destroy(): void {
    if (this.state === 'disposed') return;
    this.state = 'disposed';
    this.loadToken += 1;
    this.intersectionObserver.disconnect();
    this.resizeObserver.disconnect();
    document.removeEventListener('keydown', this.onKeyDown);
    this.exitExpanded();
    liveViewers.delete(this);
    this.disposeLive(false);
    if (this.parsed) {
      disposeObject3D(this.parsed.root);
      this.parsed = null;
    }
    this.mount.replaceChildren();
    this.noticesEl.remove();
  }

  private makeButton(parent: HTMLElement, key: string, icon: string, label: string, onClick: () => void): HTMLButtonElement {
    const button = el('button', 'tdc-btn');
    button.type = 'button';
    button.dataset.tdcAction = key;
    button.title = label;
    button.setAttribute('aria-label', label);
    button.innerHTML = icon;
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick();
    });
    parent.append(button);
    return button;
  }

  private setState(state: ViewerState): void {
    this.state = state;
    this.viewerEl.dataset.state = state;
    this.syncButtons();
  }

  private syncButtons(): void {
    const ready = this.state === 'ready';
    for (const key of ['fit', 'wireframe', 'grid', 'rotate']) {
      this.buttons[key].disabled = !ready;
    }
    this.buttons.play.disabled = !ready;
    this.buttons.download.disabled = this.config.kind !== 'file';
    this.buttons.expand.disabled = false;
    this.buttons.wireframe.setAttribute('aria-pressed', String(this.wireframe));
    this.buttons.grid.setAttribute('aria-pressed', String(this.grid?.visible ?? this.config.grid));
    this.buttons.rotate.setAttribute('aria-pressed', String(this.controls?.autoRotate ?? this.config.autorotate));
    this.buttons.play.setAttribute('aria-pressed', String(this.playing));
    this.buttons.play.setAttribute('aria-label', this.playing ? 'Pause animation' : 'Play animation');
    this.buttons.play.title = this.playing ? 'Pause animation' : 'Play animation';
    this.buttons.play.innerHTML = this.playing ? ICONS.pause : ICONS.play;
    this.buttons.expand.setAttribute('aria-pressed', String(this.expanded));
    const expandLabel = this.expanded ? 'Exit expanded view (Esc)' : 'Expand viewer';
    this.buttons.expand.setAttribute('aria-label', expandLabel);
    this.buttons.expand.title = expandLabel;
    this.buttons.expand.innerHTML = this.expanded ? ICONS.collapse : ICONS.expand;
  }

  private showLoading(text: string): void {
    this.loadingText.textContent = text;
    this.loadingEl.hidden = false;
  }

  private hideLoading(): void {
    this.loadingEl.hidden = true;
  }

  private showError(message: string, details: string[] = []): void {
    this.errorMessage.textContent = message;
    this.errorDetails.replaceChildren();
    for (const detail of Array.from(new Set(details)).filter((item) => item && item !== message)) {
      const item = el('li');
      item.textContent = detail;
      this.errorDetails.append(item);
    }
    this.errorDetails.hidden = this.errorDetails.childElementCount === 0;
    this.errorEl.hidden = false;
    this.dormantEl.hidden = true;
  }

  private hideError(): void {
    this.errorEl.hidden = true;
  }

  private showDormant(message: string): void {
    this.dormantMessage.textContent = message;
    this.dormantEl.hidden = false;
  }

  private hideDormant(): void {
    this.dormantEl.hidden = true;
  }

  private activate(): void {
    if (this.state === 'idle' || this.state === 'dormant') {
      void this.load();
    } else if (this.state === 'ready') {
      this.requestFrame();
    }
  }

  private retry(): void {
    if (this.loading) return;
    this.hideError();
    if (this.parsed) {
      this.runtimeWarnings = [];
      try {
        this.createLiveScene();
        this.hideLoading();
        this.setState('ready');
        this.requestFrame();
      } catch (error) {
        this.fail(error, this.modelWarnings);
      }
      return;
    }
    void this.load();
  }

  private reloadDormant(): void {
    if (this.state !== 'dormant') return;
    this.hideDormant();
    void this.load();
  }

  private async load(): Promise<void> {
    if (this.loading || this.state === 'disposed') return;
    if (this.state === 'ready') {
      this.requestFrame();
      return;
    }
    if (this.parsed) {
      this.loading = true;
      this.hideError();
      this.hideDormant();
      this.runtimeWarnings = [];
      try {
        this.createLiveScene();
        this.loading = false;
        this.hideLoading();
        this.setState('ready');
        this.requestFrame();
      } catch (error) {
        this.loading = false;
        this.fail(error, this.modelWarnings);
      }
      return;
    }

    this.loading = true;
    const token = ++this.loadToken;
    this.hideError();
    this.hideDormant();
    this.setState('loading');
    this.showLoading('Loading model…');

    try {
      const parsed = await this.fetchAndParse(token);
      if (!parsed || token !== this.loadToken || this.isDisposed()) {
        if (parsed) disposeObject3D(parsed.root);
        return;
      }
      this.parsed = parsed;
      this.runtimeWarnings = [];
      if (token !== this.loadToken || this.isDisposed()) return;
      this.createLiveScene();
      this.loading = false;
      this.hideLoading();
      this.setState('ready');
      this.requestFrame();
    } catch (error) {
      if (token !== this.loadToken || this.isDisposed()) return;
      this.loading = false;
      this.fail(error, this.modelWarnings);
    }
  }

  private fail(error: unknown, details: string[]): void {
    this.stopLoop();
    this.hideLoading();
    this.disposeLive(true);
    liveViewers.delete(this);
    this.setState('error');
    this.showError(friendlyLoadError(error), [...details, ...this.config.warnings]);
  }

  private isDisposed(): boolean {
    return this.state === 'disposed';
  }

  private async fetchAndParse(token: number): Promise<ParsedModel> {
    let file: ModelFileData | null = null;
    let inlineText = '';
    let kind: ModelKind;
    let inline = false;

    if (this.config.kind === 'gltf') {
      inline = true;
      inlineText = this.gltfScript?.textContent ?? '';
      if (!inlineText.trim()) throw new Error('This gltf block is empty.');
      kind = 'gltf-inline';
    } else {
      this.showLoading('Reading attachment…');
      const loaded = await this.requestModel();
      if (token !== this.loadToken) throw new Error('Cancelled');
      file = {
        name: loaded.name,
        extension: loaded.extension,
        size: loaded.size,
        buffer: base64ToArrayBuffer(loaded.base64),
      };
      kind = resolveModelKind(file.extension, file.buffer);
      this.showLoading('Preparing model…');
    }

    const external: ExternalResourceData[] = [];
    const warnings: string[] = [];
    const requested = new Set<string>();
    const loadBatch = async (batch: string[]): Promise<ExternalResponseItem[]> => {
      const fresh = batch.filter((uri) => !requested.has(uri));
      for (const uri of fresh) requested.add(uri);
      if (fresh.length === 0) return [];
      this.showLoading('Loading external resources…');
      const response = await this.requestResources(fresh);
      if (token !== this.loadToken) throw new Error('Cancelled');
      const items = response.resources ?? [];
      for (const item of items) {
        if (!item.ok) {
          warnings.push(item.error || `Missing external resource "${item.uri}".`);
          continue;
        }
        if (!item.base64) {
          warnings.push(`The external resource "${item.uri}" did not contain any data.`);
          continue;
        }
        try {
          external.push({
            uri: item.uri,
            bytes: base64ToArrayBuffer(item.base64),
            mime: item.mime || 'application/octet-stream',
            name: item.name,
          });
        } catch {
          warnings.push(`The external resource "${item.uri}" could not be decoded.`);
        }
      }
      return items;
    };

    const primaryData: string | ArrayBuffer = inline
      ? inlineText
      : (kind === 'gltf' || kind === 'obj'
        ? new TextDecoder('utf-8').decode(file!.buffer)
        : file!.buffer);
    let items = await loadBatch(collectExternalUris(kind, primaryData));

    // OBJ references an .mtl file, which in turn references texture images.
    if (kind === 'obj' && items.length > 0) {
      const textureUris: string[] = [];
      for (const item of items) {
        if (item.ok && item.base64 && /\.mtl$/i.test(item.uri.split(/[?#]/)[0])) {
          const mtlText = new TextDecoder('utf-8').decode(base64ToArrayBuffer(item.base64));
          for (const uri of collectMtlTextureUris(mtlText)) {
            if (!requested.has(uri)) textureUris.push(uri);
          }
        }
      }
      if (textureUris.length > 0) items = items.concat(await loadBatch(textureUris));
    }

    if (token !== this.loadToken) throw new Error('Cancelled');
    this.modelWarnings = warnings;
    this.showLoading('Building 3D scene…');
    const color = this.config.color || this.theme.defaultStlColor;
    let parsed: ParsedModel;
    if (inline) {
      parsed = await parseInlineGltf(inlineText, external);
    } else {
      parsed = await parseModelFile(file!, external, color);
      this.fileName = file!.name;
      this.fileSize = file!.size;
    }
    return parsed;
  }

  private async requestModel(): Promise<{ name: string; base64: string; size: number; extension: string; mime: string }> {
    const api = getWebviewApi();
    if (!api || typeof api.postMessage !== 'function') {
      throw new Error('The Joplin viewer bridge is unavailable. Reopen the note or restart Joplin.');
    }
    const response = await api.postMessage(CONTENT_SCRIPT_ID, { type: 'tdc:loadModel', src: this.config.src });
    if (!response || !response.ok || !response.data) {
      throw new Error(response?.error || 'The Joplin attachment could not be loaded.');
    }
    return response.data;
  }

  private async requestResources(uris: string[]): Promise<{ resources: Array<{ uri: string; ok: boolean; base64?: string; mime?: string; name?: string; error?: string }> }> {
    const api = getWebviewApi();
    if (!api || typeof api.postMessage !== 'function') {
      throw new Error('The Joplin viewer bridge is unavailable. Reopen the note or restart Joplin.');
    }
    const response = await api.postMessage(CONTENT_SCRIPT_ID, { type: 'tdc:loadResources', uris });
    if (!response || !response.ok || !response.data) {
      throw new Error(response?.error || 'The external glTF resources could not be loaded.');
    }
    return response.data;
  }

  private ensureLiveSlot(): void {
    if (liveViewers.has(this)) {
      liveViewers.delete(this);
      liveViewers.add(this);
      return;
    }
    while (liveViewers.size >= this.config.maxLiveViews) {
      const victim = Array.from(liveViewers).find((candidate) => candidate !== this);
      if (!victim) break;
      victim.suspendForEviction();
    }
    liveViewers.add(this);
  }

  private suspendForEviction(): void {
    if (this.state === 'dormant' || this.state === 'disposed') return;
    this.stopLoop();
    liveViewers.delete(this);
    this.disposeLive(true);
    this.setState('dormant');
    this.showDormant('This 3D view was paused to keep graphics memory free for newer views. Reload it when you need it again.');
  }

  private createLiveScene(): void {
    if (!this.parsed) throw new Error('No parsed model is available.');
    const parsed = this.parsed;
    this.ensureLiveSlot();
    this.hideError();
    this.hideDormant();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    } catch {
      throw new Error('WebGL is not available in this Joplin window. Enable hardware acceleration or update Joplin/Electron.');
    }
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    renderer.domElement.className = 'tdc-canvas';
    renderer.domElement.setAttribute('aria-label', 'Interactive 3D model. Drag to orbit, scroll to zoom, right-drag to pan.');
    renderer.domElement.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      if (this.disposingLive || this.state !== 'ready') return;
      this.stopLoop();
      liveViewers.delete(this);
      this.disposeLive(true);
      this.setState('dormant');
      this.showDormant('The graphics context was lost. Reload the 3D view to continue.');
    });
    this.canvasHost.append(renderer.domElement);

    const scene = new THREE.Scene();
    this.scene = scene;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const environmentScene = new RoomEnvironment();
    this.envRT = pmrem.fromScene(environmentScene, 0.04);
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = 1.0;
    environmentScene.dispose();
    pmrem.dispose();

    const radius = parsed.radius;
    const hemisphere = new THREE.HemisphereLight(0xffffff, this.theme.isDark ? 0x263247 : 0x8a94a6, 1.15);
    const key = new THREE.DirectionalLight(0xffffff, 2.25);
    key.position.set(radius * 3.2, radius * 4.2, radius * 3.6);
    const fill = new THREE.DirectionalLight(0xbfd4ff, 1.1);
    fill.position.set(-radius * 3.5, radius * 1.2, -radius * 2.4);
    scene.add(hemisphere, key, fill);

    const maxDim = Math.max(parsed.size.x, parsed.size.y, parsed.size.z, radius * 2);
    const grid = new THREE.GridHelper(
      Math.max(maxDim * 2.6, radius * 4),
      20,
      this.theme.isDark ? 0x7f93b2 : 0x7086a6,
      this.theme.isDark ? 0x4a5669 : 0xa9b3c2,
    );
    const gridMaterials = Array.isArray(grid.material) ? grid.material : [grid.material];
    for (const material of gridMaterials) {
      material.transparent = true;
      material.opacity = 0.32;
      material.depthWrite = false;
    }
    grid.position.y = -parsed.size.y / 2 - Math.max(radius * 0.003, 0.0005);
    grid.visible = this.config.grid;
    this.grid = grid;
    scene.add(grid);

    scene.add(parsed.root);
    const camera = new THREE.PerspectiveCamera(45, 1, 0.001, 1000);
    this.camera = camera;
    const controls = new OrbitControls(camera, renderer.domElement);
    this.controls = controls;
    controls.enableDamping = true;
    controls.dampingFactor = 0.085;
    controls.rotateSpeed = 0.82;
    controls.zoomSpeed = 0.9;
    controls.panSpeed = 0.82;
    controls.screenSpacePanning = true;
    controls.autoRotate = this.config.autorotate;
    controls.autoRotateSpeed = 1.6;
    controls.addEventListener('change', () => this.requestFrame());
    controls.addEventListener('start', () => this.requestFrame());

    this.wireframe = this.config.wireframe;
    this.applyWireframeToMaterials(this.wireframe);
    this.setupAnimations(parsed);
    this.resize();
    this.applyView(this.config.view);
    this.buttons.grid.setAttribute('aria-pressed', String(this.config.grid));
    this.buttons.rotate.setAttribute('aria-pressed', String(this.config.autorotate));
    this.buttons.wireframe.setAttribute('aria-pressed', String(this.wireframe));
    this.updateBadges();
    this.renderNotices();
    this.syncButtons();
  }

  private setupAnimations(parsed: ParsedModel): void {
    this.mixer = null;
    this.actions = [];
    this.currentAction = null;
    this.playing = false;
    this.currentClip = 0;
    this.clipSelect.replaceChildren();
    this.clipSelect.hidden = true;
    this.buttons.play.hidden = true;

    if (parsed.animations.length === 0) {
      this.buttons.play.hidden = true;
      return;
    }
    const mixer = new THREE.AnimationMixer(parsed.root);
    this.mixer = mixer;
    this.actions = parsed.animations.map((clip, index) => {
      const action = mixer.clipAction(clip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
      const option = el('option');
      option.value = String(index);
      option.textContent = clip.name || `Animation ${index + 1}`;
      this.clipSelect.append(option);
      return action;
    });
    this.buttons.play.hidden = false;
    this.buttons.play.innerHTML = ICONS.play;
    this.clipSelect.hidden = this.actions.length <= 1;
    this.clipSelect.value = '0';

    if (this.actions.length > 0) {
      this.currentAction = this.actions[0];
      this.currentAction.play();
      if (this.config.animation) {
        this.currentAction.paused = false;
        this.playing = true;
      } else {
        this.currentAction.paused = true;
        this.playing = false;
      }
      this.mixer.update(0);
    }
    this.syncButtons();
  }

  private playClip(index: number): void {
    if (!this.mixer || this.actions.length === 0) return;
    const safeIndex = Math.min(this.actions.length - 1, Math.max(0, Math.floor(index)));
    const next = this.actions[safeIndex];
    if (!next) return;
    if (this.currentAction && this.currentAction !== next) {
      this.currentAction.fadeOut(0.18);
    }
    if (this.currentAction !== next) {
      next.reset();
      next.setEffectiveWeight(1);
      next.fadeIn(0.18);
      next.play();
    } else {
      next.paused = false;
    }
    this.currentAction = next;
    this.currentClip = safeIndex;
    this.playing = true;
    this.clipSelect.value = String(safeIndex);
    this.syncButtons();
    this.requestFrame();
  }

  private togglePlay(): void {
    if (!this.mixer || !this.currentAction) return;
    if (this.playing) {
      this.currentAction.paused = true;
      this.playing = false;
    } else {
      this.currentAction.paused = false;
      this.playing = true;
    }
    this.syncButtons();
    this.requestFrame();
  }

  private async downloadOriginal(): Promise<void> {
    const api = getWebviewApi();
    if (!api || this.config.kind !== 'file' || !this.config.src) return;
    this.buttons.download.disabled = true;
    try {
      // Save through the plugin's main process: `blob:` links in the isolated
      // joplin-content:// iframe are treated as external protocols by Windows.
      const response = await api.postMessage(CONTENT_SCRIPT_ID, {
        type: 'tdc:exportModel',
        src: this.config.src,
      });
      if (response?.code === 'CANCELLED') return;
      if (!response?.ok) {
        throw new Error(response?.error || 'The original model file could not be saved.');
      }
    } catch (error) {
      this.runtimeWarnings.push(`Could not save the original file: ${friendlyLoadError(error)}`);
      this.renderNotices();
    } finally {
      this.syncButtons();
    }
  }

  private applyView(spec: ViewSpec): void {
    const camera = this.camera;
    const controls = this.controls;
    if (!camera || !controls || !this.parsed) return;
    // Flush any residual damping motion before applying an absolute view.
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = damping;
    const radius = this.parsed.radius;
    const aspect = Math.max(camera.aspect || 1, 0.05);
    this.fitDistance = fitDistanceFor(radius, 45, aspect);
    controls.minDistance = Math.max(radius * 0.06, 0.0001);
    controls.maxDistance = Math.max(this.fitDistance * 16, radius * 30);
    const baseFar = Math.max(radius * 1200, this.fitDistance * 80);

    if (spec.kind === 'camera') {
      const wanted = spec.name.toLowerCase();
      const source = this.parsed.cameras.find((candidate) => String(candidate.name || '').toLowerCase() === wanted);
      if (source && (source as THREE.PerspectiveCamera).isPerspectiveCamera) {
        source.updateWorldMatrix(true, false);
        const position = source.getWorldPosition(new THREE.Vector3());
        const direction = source.getWorldDirection(new THREE.Vector3());
        const along = -position.dot(direction);
        const target = along > 0
          ? position.clone().addScaledVector(direction, along)
          : position.clone().addScaledVector(direction, Math.max(radius * 0.3, 0.001));
        camera.position.copy(position);
        camera.fov = (source as THREE.PerspectiveCamera).fov || 45;
        camera.near = Math.max(radius * 0.0005, 0.0001);
        camera.far = Math.max(baseFar, position.length() * 20 + radius * 30);
        camera.updateProjectionMatrix();
        controls.target.copy(target);
        camera.lookAt(target);
        controls.update();
        this.requestFrame();
        return;
      }
      this.runtimeWarnings.push(
        source
          ? `Camera "${spec.name}" is orthographic, which this viewer does not support; showing the fitted isometric view instead.`
          : `Camera "${spec.name}" was not found in this model; showing the fitted isometric view instead.`,
      );
      this.renderNotices();
      this.applyPresetView('iso');
      return;
    }

    if (spec.kind === 'angles') {
      this.applySphericalView(spec.azimuth, spec.elevation, spec.distance);
      return;
    }
    this.applyPresetView(spec.preset);
  }

  private applyPresetView(preset: string): void {
    const angles = presetAngles(preset);
    this.applySphericalView(angles.azimuth, angles.elevation, 1);
  }

  private applySphericalView(azimuth: number, elevation: number, distanceMultiplier: number): void {
    const camera = this.camera;
    const controls = this.controls;
    if (!camera || !controls) return;
    const radius = this.parsed?.radius ?? 1;
    const distance = Math.max(this.fitDistance * distanceMultiplier, controls.minDistance);
    const phi = THREE.MathUtils.degToRad(90 - elevation);
    const theta = THREE.MathUtils.degToRad(azimuth);
    const offset = new THREE.Vector3().setFromSphericalCoords(distance, phi, theta);
    camera.position.copy(offset);
    camera.fov = 45;
    camera.near = Math.max(radius * 0.0005, 0.0001);
    camera.far = Math.max(radius * 1200, this.fitDistance * 80, distance * 20);
    camera.updateProjectionMatrix();
    controls.target.set(0, 0, 0);
    camera.lookAt(controls.target);
    controls.update();
    this.requestFrame();
  }

  private resetView(): void {
    if (this.state !== 'ready') return;
    this.applyView(this.config.view);
  }

  private applyWireframeToMaterials(value: boolean): void {
    if (!this.parsed) return;
    this.parsed.root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!(mesh as any).isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (!material) continue;
        (material as any).wireframe = value;
        material.needsUpdate = true;
      }
    });
  }

  private setWireframe(value: boolean): void {
    if (this.state !== 'ready') return;
    this.wireframe = value;
    this.applyWireframeToMaterials(value);
    this.syncButtons();
    this.requestFrame();
  }

  private setGrid(value: boolean): void {
    if (this.state !== 'ready' || !this.grid) return;
    this.grid.visible = value;
    this.syncButtons();
    this.requestFrame();
  }

  private setAutoRotate(value: boolean): void {
    if (this.state !== 'ready' || !this.controls) return;
    this.controls.autoRotate = value;
    this.syncButtons();
    this.requestFrame();
  }

  private toggleExpand(): void {
    if (this.expanded) {
      this.exitExpanded();
      return;
    }
    this.expanded = true;
    this.block.classList.add('tdc-expanded');
    document.body.classList.add('tdc-has-expanded');
    this.syncButtons();
    requestAnimationFrame(() => {
      this.resize();
      this.requestFrame();
    });
  }

  private exitExpanded(): void {
    if (!this.expanded) return;
    this.expanded = false;
    this.block.classList.remove('tdc-expanded');
    document.body.classList.remove('tdc-has-expanded');
    this.syncButtons();
    requestAnimationFrame(() => {
      this.resize();
      this.requestFrame();
    });
  }

  private resize(): void {
    if (!this.renderer || !this.camera) return;
    const width = Math.max(1, Math.floor(this.canvasHost.clientWidth));
    const height = Math.max(1, Math.floor(this.canvasHost.clientHeight));
    if (width < 2 || height < 2) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.requestFrame();
  }

  private requestFrame(): void {
    this.needsFrame = true;
    if (this.state !== 'ready' || !this.visible || this.raf !== 0 || this.ticking) return;
    this.raf = requestAnimationFrame((time) => this.tick(time));
  }

  private tick(time: number): void {
    this.raf = 0;
    if (this.state !== 'ready' || !this.visible || !this.renderer || !this.scene || !this.camera) return;
    this.ticking = true;
    const dt = this.lastFrameTime > 0 ? Math.min(0.1, Math.max(0, (time - this.lastFrameTime) / 1000)) : 0;
    this.lastFrameTime = time;
    let changed = false;
    if (this.controls) changed = this.controls.update(dt);
    if (this.mixer && this.playing) this.mixer.update(dt);
    this.renderer.render(this.scene, this.camera);
    const keepGoing = this.needsFrame || changed || this.playing || Boolean(this.controls?.autoRotate);
    this.needsFrame = false;
    this.ticking = false;
    if (keepGoing) {
      this.raf = requestAnimationFrame((nextTime) => this.tick(nextTime));
    } else {
      this.lastFrameTime = 0;
    }
  }

  private stopLoop(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.lastFrameTime = 0;
  }

  private disposeLive(keepModel: boolean): void {
    this.disposingLive = true;
    this.stopLoop();
    if (this.mixer) {
      this.mixer.stopAllAction();
      if (this.parsed) this.mixer.uncacheRoot(this.parsed.root);
      this.mixer = null;
    }
    this.actions = [];
    this.currentAction = null;
    this.playing = false;
    if (this.controls) {
      this.controls.dispose();
      this.controls = null;
    }
    if (this.scene) {
      if (this.grid) {
        this.scene.remove(this.grid);
      }
      if (this.parsed && keepModel) {
        this.scene.remove(this.parsed.root);
      }
    }
    if (this.grid) {
      this.grid.geometry.dispose();
      const materials = Array.isArray(this.grid.material) ? this.grid.material : [this.grid.material];
      for (const material of materials) material.dispose();
      this.grid = null;
    }
    if (this.envRT) {
      this.envRT.dispose();
      this.envRT = null;
    }
    if (this.renderer) {
      const canvas = this.renderer.domElement;
      this.renderer.dispose();
      this.renderer.forceContextLoss();
      canvas.remove();
      this.renderer = null;
    }
    this.scene = null;
    this.camera = null;
    this.disposingLive = false;
  }

  private currentNotices(): string[] {
    return Array.from(new Set([...this.config.warnings, ...this.modelWarnings, ...this.runtimeWarnings].filter(Boolean)));
  }

  private renderNotices(): void {
    const notices = this.currentNotices();
    this.noticesEl.replaceChildren();
    if (notices.length === 0) {
      this.noticesEl.hidden = true;
      return;
    }
    for (const notice of notices) {
      const row = el('div', 'tdc-notice');
      const icon = el('span', 'tdc-notice-icon');
      icon.innerHTML = ICONS.warning;
      const text = el('span', 'tdc-notice-text');
      text.textContent = notice;
      row.append(icon, text);
      this.noticesEl.append(row);
    }
    this.noticesEl.hidden = false;
  }

  private updateBadges(): void {
    if (!this.parsed) return;
    const kind = this.parsed.kind;
    this.formatBadge.textContent = kind === 'gltf-inline' ? 'GLTF' : kind.toUpperCase();
    const pieces: string[] = [];
    if (this.fileSize !== null) pieces.push(formatBytes(this.fileSize));
    if (this.parsed.triangleCount > 0) {
      pieces.push(`${this.parsed.triangleCount.toLocaleString('en-US')} triangles`);
    } else {
      pieces.push(`${this.parsed.pointCount.toLocaleString('en-US')} points`);
    }
    this.metaBadge.textContent = pieces.join(' · ');
    this.metaBadge.hidden = false;
    if (!this.config.title) {
      this.titleEl.textContent = kind === 'gltf-inline' ? 'Inline glTF' : (this.fileName || '3D model');
    }
    this.viewerEl.setAttribute('aria-label', `3D model viewer: ${this.titleEl.textContent || 'model'}`);
  }
}
