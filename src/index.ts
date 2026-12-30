import joplin, { ContentScriptType, SettingItemType } from 'api';
import { exportResourceToFolder, registerCommands } from './main/commands';
import { ResourceService } from './main/resourceLoader';
import { parseResourceReference } from './shared/uri';

const CONTENT_SCRIPT_ID = 'threeDCodeblock';
const SETTINGS_SECTION = 'threeDCodeblocks';

const resourceService = new ResourceService(joplin);

joplin.plugins.register({
  onStart: async function onStart() {
    await joplin.settings.registerSection(SETTINGS_SECTION, {
      label: '3D Codeblocks',
      iconName: 'fas fa-cube',
      description: 'View GLB, glTF, STL, OBJ, PLY and 3MF models inside notes using three.js.',
    });

    await joplin.settings.registerSettings({
      defaultHeight: {
        value: 400,
        type: SettingItemType.Int,
        public: true,
        section: SETTINGS_SECTION,
        label: 'Default viewer height (px)',
        description: 'Height of 3D blocks that do not set their own "height:" value. Allowed range: 80–4000.',
        minimum: 80,
        maximum: 2000,
        step: 10,
      },
      defaultView: {
        value: 'iso',
        type: SettingItemType.String,
        public: true,
        section: SETTINGS_SECTION,
        label: 'Default camera view',
        description: 'Initial view for blocks that do not set "view:".',
        isEnum: true,
        options: {
          iso: 'Isometric',
          front: 'Front',
          back: 'Back',
          left: 'Left',
          right: 'Right',
          top: 'Top',
          bottom: 'Bottom',
        },
      },
      showGrid: {
        value: false,
        type: SettingItemType.Bool,
        public: true,
        section: SETTINGS_SECTION,
        label: 'Show ground grid by default',
        description: 'Blocks can override this with "grid: true" or "grid: false".',
      },
      autoRotate: {
        value: false,
        type: SettingItemType.Bool,
        public: true,
        section: SETTINGS_SECTION,
        label: 'Auto-rotate models by default',
        description: 'Blocks can override this with "autorotate: true" or "autorotate: false".',
      },
      autoplayAnimations: {
        value: true,
        type: SettingItemType.Bool,
        public: true,
        section: SETTINGS_SECTION,
        label: 'Play glTF/GLB animations on load',
        description: 'Animations pause automatically while the viewer is scrolled out of sight.',
      },
      defaultStlColor: {
        value: '',
        type: SettingItemType.String,
        public: true,
        section: SETTINGS_SECTION,
        label: 'Default STL color (hex, optional)',
        description: 'For example #4f8cff. Leave empty for a theme-aware blue. A block can override it with "color: #rrggbb".',
      },
      maxModelSizeMb: {
        value: 80,
        type: SettingItemType.Int,
        public: true,
        section: SETTINGS_SECTION,
        label: 'Maximum model size (MB)',
        description: 'Models larger than this are refused before being read into the viewer. Range: 1–512.',
        minimum: 1,
        maximum: 512,
      },
      allowRemote: {
        value: false,
        type: SettingItemType.Bool,
        public: true,
        section: SETTINGS_SECTION,
        label: 'Allow external resources (http/https)',
        description: 'Also download models and glTF .bin/texture files from web addresses. Off by default.',
        advanced: true,
      },
      maxLiveViews: {
        value: 6,
        type: SettingItemType.Int,
        public: true,
        section: SETTINGS_SECTION,
        label: 'Maximum live 3D views',
        description: 'Older viewers release their WebGL context when this many are active. Range: 1–12.',
        minimum: 1,
        maximum: 12,
        advanced: true,
      },
    });

    await joplin.contentScripts.register(
      ContentScriptType.MarkdownItPlugin,
      CONTENT_SCRIPT_ID,
      './markdownItPlugin.js',
    );

    await joplin.contentScripts.onMessage(CONTENT_SCRIPT_ID, async (message: any) => {
      if (!message || typeof message !== 'object') {
        return { ok: false, code: 'BAD_REQUEST', error: 'Invalid 3D viewer request.' };
      }
      if (message.type === 'tdc:loadModel') {
        return resourceService.loadModel(String(message.src ?? ''));
      }
      if (message.type === 'tdc:loadResources') {
        return resourceService.loadResources(Array.isArray(message.uris) ? message.uris : []);
      }
      if (message.type === 'tdc:exportModel') {
        const resourceId = parseResourceReference(String(message.src ?? ''));
        if (!resourceId) {
          return { ok: false, code: 'INVALID_SRC', error: 'Provide a Joplin resource ID (:/id) to export.' };
        }
        try {
          return await exportResourceToFolder(joplin, resourceService, resourceId);
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error);
          return { ok: false, code: 'EXPORT_FAILED', error: text };
        }
      }
      return { ok: false, code: 'BAD_REQUEST', error: `Unknown 3D viewer request "${String(message.type ?? '')}".` };
    });

    await registerCommands(joplin, resourceService);
  },
});
