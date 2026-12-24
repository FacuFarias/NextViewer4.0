import {
  CLINICAL_MOUSE_TOOLS, DEFAULT_MOUSE_TOOL_BINDINGS, DEFAULT_SHIFT_MOUSE_TOOL_BINDINGS,
  type MouseToolBindings, type ClinicalMouseTool,
} from '../types/tools';
import { defaultShortcutBindings, normalizeShortcutBindings, type ShortcutBindings } from './keyboardShortcuts';
import { defaultWindowPresets, normalizeWindowPresets, type WindowPreset } from './windowLevelPresets';
import { getPersonalizationAccessToken } from './tokenHandoff';

export interface ViewerPreferences {
  mouseToolBindings: MouseToolBindings;
  shiftMouseToolBindings: MouseToolBindings;
  shortcuts: ShortcutBindings;
  shortcutSchemaVersion: 2;
  windowLevelPresets: WindowPreset[];
}

export interface ViewerPreferencesSnapshot {
  preferences: ViewerPreferences;
  revision: number;
}

export function defaultViewerPreferences(): ViewerPreferences {
  return {
    mouseToolBindings: { ...DEFAULT_MOUSE_TOOL_BINDINGS },
    shiftMouseToolBindings: { ...DEFAULT_SHIFT_MOUSE_TOOL_BINDINGS },
    shortcuts: defaultShortcutBindings(),
    shortcutSchemaVersion: 2,
    windowLevelPresets: defaultWindowPresets(),
  };
}

function normalizeMouseBindings(raw: unknown, defaults: MouseToolBindings): MouseToolBindings {
  const stored = raw as Partial<MouseToolBindings> | null;
  const valid = (tool: unknown): tool is ClinicalMouseTool => CLINICAL_MOUSE_TOOLS.includes(tool as ClinicalMouseTool);
  return {
    primary: valid(stored?.primary) ? stored.primary : defaults.primary,
    auxiliary: valid(stored?.auxiliary) ? stored.auxiliary : defaults.auxiliary,
    secondary: valid(stored?.secondary) ? stored.secondary : defaults.secondary,
  };
}

export function normalizeViewerPreferences(raw: unknown): ViewerPreferences {
  const data = raw as Partial<ViewerPreferences> | null;
  return {
    mouseToolBindings: normalizeMouseBindings(data?.mouseToolBindings, DEFAULT_MOUSE_TOOL_BINDINGS),
    shiftMouseToolBindings: normalizeMouseBindings(data?.shiftMouseToolBindings, DEFAULT_SHIFT_MOUSE_TOOL_BINDINGS),
    shortcuts: normalizeShortcutBindings(data?.shortcuts, data?.shortcutSchemaVersion !== 2),
    shortcutSchemaVersion: 2,
    windowLevelPresets: normalizeWindowPresets(data?.windowLevelPresets),
  };
}

/** Previous browser-wide settings can be explicitly imported by the signed-in user. */
export function readLegacyViewerPreferences(): ViewerPreferences | null {
  try {
    const mouse = window.localStorage.getItem('nextviewer.mouseToolBindings');
    const shift = window.localStorage.getItem('nextviewer.shiftMouseToolBindings');
    const shortcuts = window.localStorage.getItem('nextviewer.keyboardShortcuts.v1');
    if (mouse === null && shift === null && shortcuts === null) return null;

    const parse = (value: string | null) => {
      try { return value ? JSON.parse(value) : null; } catch { return null; }
    };
    const mouseBindings = parse(mouse);
    const previousDefault = mouseBindings?.primary === 'WindowLevel' &&
      (mouseBindings.auxiliary === 'Zoom' && mouseBindings.secondary === 'Pan' ||
        mouseBindings.auxiliary === 'Pan' && mouseBindings.secondary === 'WindowLevel');

    return normalizeViewerPreferences({
      mouseToolBindings: previousDefault ? DEFAULT_MOUSE_TOOL_BINDINGS : mouseBindings,
      shiftMouseToolBindings: parse(shift),
      shortcuts: parse(shortcuts),
    });
  } catch {
    return null;
  }
}

export class ViewerPreferencesError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

async function requestPreferences(init: RequestInit): Promise<ViewerPreferencesSnapshot> {
  const token = getPersonalizationAccessToken();
  if (!token) throw new ViewerPreferencesError('Abre el estudio desde NextRIS para guardar preferencias personales.', 401);
  const response = await fetch('/nextris-api/viewer/preferences', {
    ...init,
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.success || !Number.isSafeInteger(payload.data?.revision) || payload.data.revision < 0) {
    throw new ViewerPreferencesError(payload.message || 'No se pudieron recuperar o guardar las preferencias.', response.status);
  }
  return {
    preferences: normalizeViewerPreferences(payload.data.preferences),
    revision: payload.data.revision,
  };
}

export function loadViewerPreferences(signal: AbortSignal): Promise<ViewerPreferencesSnapshot> {
  return requestPreferences({ method: 'GET', signal });
}

export function saveViewerPreferences(
  preferences: ViewerPreferences, revision: number, signal: AbortSignal,
): Promise<ViewerPreferencesSnapshot> {
  return requestPreferences({ method: 'PUT', body: JSON.stringify({ preferences, revision }), signal });
}
