export interface ViewerTheme {
  isDark: boolean;
  foreground: string;
  background: string;
  defaultStlColor: string;
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseCssColor(value: string): Rgba | null {
  const match = value.trim().match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/i);
  if (!match) return null;
  let alpha = match[4] === undefined ? 1 : Number(match[4].replace('%', ''));
  if (match[4]?.endsWith('%')) alpha /= 100;
  return {
    r: Number(match[1]),
    g: Number(match[2]),
    b: Number(match[3]),
    a: Number.isFinite(alpha) ? alpha : 1,
  };
}

function luminance(color: Rgba): number {
  return (0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b) / 255;
}

function toCss(color: Rgba): string {
  return `rgb(${Math.round(color.r)}, ${Math.round(color.g)}, ${Math.round(color.b)})`;
}

/**
 * Joplin themes the note viewer through CSS, not necessarily through
 * prefers-color-scheme. Reading the computed foreground/background colours
 * keeps the 3D chrome and default STL material consistent with the note theme.
 */
export function getViewerTheme(): ViewerTheme {
  const bodyStyle = getComputedStyle(document.body);
  const htmlStyle = getComputedStyle(document.documentElement);
  const foreground = parseCssColor(bodyStyle.color) ?? parseCssColor(htmlStyle.color) ?? { r: 45, g: 45, b: 45, a: 1 };

  let background = parseCssColor(bodyStyle.backgroundColor);
  if (!background || background.a < 0.05) background = parseCssColor(htmlStyle.backgroundColor);

  const isDark = background && background.a >= 0.05
    ? luminance(background) < 0.42
    : luminance(foreground) > 0.58;

  return {
    isDark,
    foreground: toCss(foreground),
    background: background && background.a >= 0.05 ? toCss(background) : (isDark ? '#1f1f1f' : '#ffffff'),
    defaultStlColor: isDark ? '#8fb8ff' : '#4f7cff',
  };
}
