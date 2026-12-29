import type MarkdownIt from 'markdown-it';
import type Token from 'markdown-it/lib/token.mjs';
import {
  render3DBlockHtml,
  renderInlineGltfHtml,
  type RendererSettings,
} from './shared/blockConfig';

interface MarkdownItPluginOptions {
  settingValue?: (key: string) => unknown;
}

function readSettings(options: MarkdownItPluginOptions): RendererSettings {
  const read = (key: string, fallback: unknown): unknown => {
    try {
      const value = options?.settingValue?.(key);
      return value === undefined || value === null ? fallback : value;
    } catch {
      return fallback;
    }
  };

  return {
    defaultHeight: Number(read('defaultHeight', 400)),
    defaultView: String(read('defaultView', 'iso')),
    defaultStlColor: String(read('defaultStlColor', '')),
    showGrid: Boolean(read('showGrid', false)),
    autoRotate: Boolean(read('autoRotate', false)),
    autoplayAnimations: Boolean(read('autoplayAnimations', true)),
    maxLiveViews: Number(read('maxLiveViews', 6)),
  };
}

export default function threeDCodeblocksContentScript(_context: { contentScriptId: string }) {
  return {
    plugin(markdownIt: MarkdownIt, pluginOptions: MarkdownItPluginOptions) {
      const defaultRender = markdownIt.renderer.rules.fence
        ?? ((tokens: Token[], idx: number, options: any, env: any, self: any) => self.renderToken(tokens, idx, options, env, self));

      markdownIt.renderer.rules.fence = (tokens: Token[], idx: number, options: any, env: any, self: any) => {
        const token = tokens[idx];
        const info = String(token.info ?? '').trim();
        const language = info.split(/\s+/)[0].toLowerCase();

        if (language !== '3d' && language !== 'gltf') {
          return defaultRender(tokens, idx, options, env, self);
        }

        const settings = readSettings(pluginOptions);
        if (language === '3d') {
          return render3DBlockHtml(info, String(token.content ?? ''), settings);
        }
        return renderInlineGltfHtml(String(token.content ?? ''), settings);
      };
    },
    assets() {
      return [
        { name: 'threeDViewer.css' },
        { name: 'threeDViewer.js' },
      ];
    },
  };
}
