import { describe, expect, it } from 'vitest';
import {
  buildInsertBlock,
  parse3DBlock,
  render3DBlockHtml,
  renderInlineGltfHtml,
  resolveBlockOptions,
  type RendererSettings,
} from '../src/shared/blockConfig';
import { escapeAttr, escapeHtml, scriptSafeJsonText } from '../src/shared/html';
import { parseViewSpec, serializeViewSpec } from '../src/shared/viewSpec';
import {
  extensionOf,
  parseMarkdownLink,
  parseResourceReference,
  titleWithoutExtension,
  uriTitleCandidates,
} from '../src/shared/uri';

const settings: RendererSettings = {
  defaultHeight: 400,
  defaultView: 'front',
  defaultStlColor: '',
  showGrid: false,
  autoRotate: false,
  autoplayAnimations: true,
  maxLiveViews: 6,
};

describe('parse3DBlock', () => {
  it('parses a resource link, title, height, view and flags', () => {
    const config = parse3DBlock([
      'file: [机械臂](:/0123456789abcdef0123456789abcdef)',
      'title: Robot arm',
      'height: 520',
      'view: 45, 30, 1.25',
      'color: #4f8cff',
      'grid: yes',
      'wireframe: on',
      'autorotate: 1',
      'animation: false',
    ].join('\n'));

    expect(config.errors).toEqual([]);
    expect(config.warnings).toEqual([]);
    expect(config.src).toBe(':/0123456789abcdef0123456789abcdef');
    expect(config.title).toBe('Robot arm');
    expect(config.height).toBe(520);
    expect(config.view).toEqual({ kind: 'angles', azimuth: 45, elevation: 30, distance: 1.25 });
    expect(config.color).toBe('#4f8cff');
    expect(config.grid).toBe(true);
    expect(config.wireframe).toBe(true);
    expect(config.autorotate).toBe(true);
    expect(config.animation).toBe(false);
  });

  it('accepts a single bare line, including a Markdown resource link', () => {
    const config = parse3DBlock('[model.glb](:/0123456789abcdef0123456789abcdef)');
    expect(config.errors).toEqual([]);
    expect(config.src).toBe(':/0123456789abcdef0123456789abcdef');
    expect(config.title).toBe('model.glb');
  });

  it('lets the last file value win and reports unknown keys without failing', () => {
    const config = parse3DBlock([
      'file: old.glb',
      'file: new.glb',
      'author: nobody',
      'title: "A quoted: title"',
    ].join('\n'));
    expect(config.errors).toEqual([]);
    expect(config.src).toBe('new.glb');
    expect(config.title).toBe('A quoted: title');
    expect(config.warnings).toEqual(['Line 3: unknown key "author"; ignored.']);
  });

  it('reports missing files and invalid numeric fields', () => {
    const missing = parse3DBlock('title: Nothing');
    expect(missing.errors[0]).toContain('Missing "file:"');

    const invalid = parse3DBlock([
      'file: model.glb',
      'height: 20',
      'view: diagonal',
      'color: blue',
      'grid: sometimes',
    ].join('\n'));
    expect(invalid.errors).toHaveLength(2);
    expect(invalid.errors[0]).toContain('height must be between 80 and 4000');
    expect(invalid.errors[1]).toContain('Invalid view "diagonal"');
    expect(invalid.warnings).toHaveLength(2);
    expect(invalid.color).toBeNull();
    expect(invalid.grid).toBeNull();
  });

  it('keeps comments and blank lines out of the configuration', () => {
    const config = parse3DBlock('\n# comment\nfile: model.stl\n\nheight: 300\n');
    expect(config.errors).toEqual([]);
    expect(config.height).toBe(300);
  });
});

describe('resolveBlockOptions', () => {
  it('uses plugin defaults only when the block omits a value', () => {
    const omitted = resolveBlockOptions(parse3DBlock('file: model.glb'), settings);
    expect(omitted).toMatchObject({
      height: 400,
      view: 'front',
      grid: false,
      autorotate: false,
      animation: true,
      maxLiveViews: 6,
    });

    const explicit = resolveBlockOptions(parse3DBlock('file: model.glb\nview: iso\nheight: 300\nheight: 320'), settings);
    expect(explicit.view).toBe('iso');
    expect(explicit.height).toBe(320);
  });
});

describe('rendered block HTML', () => {
  it('renders editable metadata, data attributes and an escaped source block', () => {
    const html = render3DBlockHtml('3d', 'file: :/0123456789abcdef0123456789abcdef\ntitle: A <B> & "C"', settings);
    expect(html).toContain('class="tdc-block joplin-editable"');
    expect(html).toContain('data-tdc-block="true"');
    expect(html).toContain('data-tdc-kind="file"');
    expect(html).toContain('data-tdc-src=":/0123456789abcdef0123456789abcdef"');
    expect(html).toContain('data-tdc-height="400"');
    expect(html).toContain('data-joplin-language="3d"');
    expect(html).toContain('data-joplin-source-close="&#10;```&#10;"');
    expect(html).toContain('A &lt;B&gt; &amp; &quot;C&quot;');
    expect(html).not.toContain('A <B> & "C"');
  });

  it('renders invalid configurations as an error card instead of a viewer', () => {
    const html = render3DBlockHtml('3d', 'height: 300', settings);
    expect(html).toContain('data-tdc-invalid="true"');
    expect(html).toContain('3D block needs attention');
    expect(html).not.toContain('data-tdc-block="true"');
    expect(html).toContain('class="joplin-source"');
  });

  it('embeds inline glTF JSON safely and validates it', () => {
    const source = '{"asset":{"version":"2.0"},"nodes":[{"name":"</script><img src=x onerror=alert(1)>"}]}';
    const html = renderInlineGltfHtml(source, settings);
    expect(html).toContain('data-tdc-kind="gltf"');
    expect(html).toContain('data-tdc-gltf="true"');
    expect(html).not.toContain('</script><img');
    expect(html).toContain('\\u003c/script>');

    const broken = renderInlineGltfHtml('{ not json }', settings);
    expect(broken).toContain('data-tdc-invalid="true"');
    expect(broken).toContain('could not be parsed');
  });
});

describe('HTML and URI helpers', () => {
  it('escapes HTML, attributes and script JSON', () => {
    expect(escapeHtml('<a href="x">&\'')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
    expect(escapeAttr('a\nb')).toBe('a&#10;b');
    expect(scriptSafeJsonText('{"x":"</script>"}')).toBe('{"x":"\\u003c/script>"}');
  });

  it('recognises resource references and Markdown links', () => {
    const id = '0123456789abcdef0123456789abcdef';
    for (const value of [`: /`.replace(' ', '') + id, `joplin://${id}`, `resource:${id}`, id, `[x](:/${id})`]) {
      expect(parseResourceReference(value)).toBe(id);
    }
    expect(parseResourceReference('model.glb')).toBeNull();
    expect(parseMarkdownLink('[A model](:/abc "title")')).toEqual({ label: 'A model', href: ':/abc' });
  });

  it('creates title candidates and extensions for nested glTF URIs', () => {
    expect(uriTitleCandidates('textures/My%20Map.png?v=2')).toEqual([
      'textures/My Map.png',
      'My Map.png',
      'textures/My%20Map.png',
      'My%20Map.png',
    ]);
    expect(extensionOf('folder/model.GLB?x=1')).toBe('glb');
    expect(titleWithoutExtension('folder/my.model.glb')).toBe('my.model');
  });
});

describe('view specs', () => {
  it('parses presets, angles and camera names', () => {
    expect(parseViewSpec('ISO').view).toEqual({ kind: 'preset', preset: 'iso' });
    expect(parseViewSpec('camera:Section A').view).toEqual({ kind: 'camera', name: 'Section A' });
    expect(parseViewSpec('370,-30,2').view).toEqual({ kind: 'angles', azimuth: 10, elevation: -30, distance: 2 });
    expect(serializeViewSpec({ kind: 'angles', azimuth: 10, elevation: -30, distance: 2 })).toBe('10,-30,2');
  });

  it('rejects bad elevation, distance and unknown names', () => {
    expect(parseViewSpec('0,90,1').error).toContain('between -89 and 89');
    expect(parseViewSpec('0,0,0').error).toContain('greater than 0');
    expect(parseViewSpec('camera:').error).toContain('needs a name');
    expect(parseViewSpec('somewhere').error).toContain('Invalid view');
  });
});

describe('buildInsertBlock', () => {
  it('creates a compact block with optional fields', () => {
    const id = '0123456789abcdef0123456789abcdef';
    expect(buildInsertBlock({ resourceId: id, title: 'Robot', height: 460, view: 'front', grid: true })).toBe([
      '```3d',
      `file: :/${id}`,
      'title: Robot',
      'height: 460',
      'view: front',
      'grid: true',
      '```',
    ].join('\n'));
  });
});
