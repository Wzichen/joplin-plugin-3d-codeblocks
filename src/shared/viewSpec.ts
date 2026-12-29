export const VIEW_PRESETS = ['iso', 'front', 'back', 'left', 'right', 'top', 'bottom'] as const;

export type ViewPreset = (typeof VIEW_PRESETS)[number];

export type ViewSpec =
  | { kind: 'preset'; preset: ViewPreset }
  | { kind: 'angles'; azimuth: number; elevation: number; distance: number }
  | { kind: 'camera'; name: string };

export const DEFAULT_VIEW: ViewSpec = { kind: 'preset', preset: 'iso' };

export interface ViewParseResult {
  view: ViewSpec;
  error?: string;
}

function finiteNumber(value: string): number | null {
  if (value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseViewSpec(rawValue: string): ViewParseResult {
  const raw = rawValue.trim();
  const lower = raw.toLowerCase();

  if ((VIEW_PRESETS as readonly string[]).includes(lower)) {
    return { view: { kind: 'preset', preset: lower as ViewPreset } };
  }

  if (lower.startsWith('camera:')) {
    const name = raw.slice(raw.indexOf(':') + 1).trim();
    if (!name) {
      return { view: DEFAULT_VIEW, error: 'Camera view needs a name after "camera:".' };
    }
    return { view: { kind: 'camera', name } };
  }

  const parts = raw.split(',').map((part) => part.trim());
  if (parts.length === 3) {
    const azimuth = finiteNumber(parts[0]);
    const elevation = finiteNumber(parts[1]);
    const distance = finiteNumber(parts[2]);
    if (azimuth !== null && elevation !== null && distance !== null) {
      if (elevation < -89 || elevation > 89) {
        return {
          view: DEFAULT_VIEW,
          error: `View elevation must be between -89 and 89 degrees (got "${parts[1]}").`,
        };
      }
      if (distance <= 0) {
        return {
          view: DEFAULT_VIEW,
          error: `View distance must be greater than 0 (got "${parts[2]}").`,
        };
      }
      return {
        view: {
          kind: 'angles',
          azimuth: ((azimuth % 360) + 360) % 360,
          elevation,
          distance,
        },
      };
    }
  }

  return {
    view: DEFAULT_VIEW,
    error: `Invalid view "${raw}". Use iso, front, back, left, right, top, bottom, camera:<name>, or azimuth,elevation,distance.`,
  };
}

function formatNumber(value: number): string {
  return Number(value.toFixed(4)).toString();
}

export function serializeViewSpec(view: ViewSpec): string {
  if (view.kind === 'preset') return view.preset;
  if (view.kind === 'camera') return `camera:${view.name}`;
  return `${formatNumber(view.azimuth)},${formatNumber(view.elevation)},${formatNumber(view.distance)}`;
}
