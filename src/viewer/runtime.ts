import { ViewerController } from './ViewerController';

declare global {
  interface Window {
    __tdcRuntimeLoaded?: boolean;
    __tdcRescan?: () => void;
  }
}

const registry = new Map<HTMLElement, ViewerController>();
let scanTimer = 0;

function scan(): void {
  const blocks = document.querySelectorAll<HTMLElement>('[data-tdc-block][data-tdc-kind]');
  for (const block of blocks) {
    if (registry.has(block)) continue;
    try {
      registry.set(block, new ViewerController(block));
    } catch (error) {
      console.error('[3D Codeblocks] Could not initialise a 3D block:', error);
    }
  }

  for (const [block, controller] of Array.from(registry.entries())) {
    if (block.isConnected) continue;
    try {
      controller.destroy();
    } catch (error) {
      console.error('[3D Codeblocks] Could not clean up a 3D block:', error);
    }
    registry.delete(block);
  }
}

function scheduleScan(): void {
  if (scanTimer) return;
  scanTimer = window.setTimeout(() => {
    scanTimer = 0;
    scan();
  }, 30);
}

function disposeAll(): void {
  for (const controller of registry.values()) {
    try {
      controller.destroy();
    } catch (error) {
      console.error('[3D Codeblocks] Could not dispose a 3D block:', error);
    }
  }
  registry.clear();
}

function init(): void {
  const root = document.body ?? document.documentElement;
  const observer = new MutationObserver(() => scheduleScan());
  observer.observe(root, { childList: true, subtree: true });
  document.addEventListener('joplin-noteDidUpdate', scheduleScan);
  window.addEventListener('pagehide', disposeAll);
  window.addEventListener('beforeunload', disposeAll);

  if (window.__TDC_E2E__) {
    window.__tdcDebug = {
      list: () => Array.from(registry.values()).map((controller) => controller.debugInfo()),
    };
  }

  window.__tdcRescan = scan;
  scan();
  scheduleScan();
}

if (window.__tdcRuntimeLoaded) {
  window.__tdcRescan?.();
} else {
  window.__tdcRuntimeLoaded = true;
  init();
}
