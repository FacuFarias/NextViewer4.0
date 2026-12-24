import { CLINICAL_MOUSE_TOOLS, type ClinicalMouseTool } from '../types/tools';
import { DEFAULT_WINDOW_PRESETS } from './windowLevelPresets';

const VIEWER_SHORTCUTS = [
  { id: 'defaultToolset', label: 'Toolset predeterminado', group: 'Herramientas', keys: ['Escape'] },
  { id: 'toggleToolset', label: 'Alternar toolset', group: 'Herramientas', keys: ['T'] },
  { id: 'nextSeries', label: 'Serie siguiente', group: 'Navegación', keys: ['PageDown', 'N'] },
  { id: 'previousSeries', label: 'Serie anterior', group: 'Navegación', keys: ['PageUp', 'E'] },
  { id: 'nextImage', label: 'Desplazar hacia abajo / imagen siguiente', group: 'Navegación', keys: ['X'] },
  { id: 'previousImage', label: 'Desplazar hacia arriba / imagen anterior', group: 'Navegación', keys: ['C'] },
  { id: 'firstImage', label: 'Primera imagen', group: 'Navegación', keys: ['Home'] },
  { id: 'lastImage', label: 'Última imagen', group: 'Navegación', keys: ['End'] },
  { id: 'nextPanel', label: 'Viewport siguiente', group: 'Navegación', keys: [] },
  { id: 'previousPanel', label: 'Viewport anterior', group: 'Navegación', keys: [] },
  { id: 'flipHorizontal', label: 'Voltear horizontalmente', group: 'Transformación de imagen', keys: ['H'] },
  { id: 'flipVertical', label: 'Voltear verticalmente', group: 'Transformación de imagen', keys: ['V'] },
  { id: 'rotateRight', label: 'Rotar a la derecha', group: 'Transformación de imagen', keys: ['R'] },
  { id: 'rotateLeft', label: 'Rotar a la izquierda', group: 'Transformación de imagen', keys: ['L'] },
  { id: 'invertColors', label: 'Invertir colores', group: 'Transformación de imagen', keys: ['I'] },
  { id: 'zoomIn', label: 'Acercar', group: 'Transformación de imagen', keys: [] },
  { id: 'zoomOut', label: 'Alejar', group: 'Transformación de imagen', keys: [] },
  { id: 'zoomFit', label: 'Ajustar zoom a la pantalla', group: 'Transformación de imagen', keys: [] },
  { id: 'resetView', label: 'Restablecer vista', group: 'Transformación de imagen', keys: [] },
  { id: 'panLeft', label: 'Desplazar a la izquierda', group: 'Transformación de imagen', keys: ['ArrowLeft'] },
  { id: 'panRight', label: 'Desplazar a la derecha', group: 'Transformación de imagen', keys: ['ArrowRight'] },
  { id: 'panUp', label: 'Desplazar hacia arriba', group: 'Transformación de imagen', keys: ['ArrowUp'] },
  { id: 'panDown', label: 'Desplazar hacia abajo', group: 'Transformación de imagen', keys: ['ArrowDown'] },
  { id: 'toggleOverlays', label: 'Mostrar / ocultar información DICOM', group: 'Visualización', keys: [] },
  { id: 'toggleAnnotations', label: 'Mostrar / ocultar anotaciones de imagen', group: 'Visualización', keys: ['Space'] },
  { id: 'toggleScale', label: 'Mostrar / ocultar escala', group: 'Visualización', keys: ['O'] },
  { id: 'toggleMpr', label: 'Activar / desactivar MPR', group: 'Visualización', keys: [] },
  { id: 'referenceLines', label: 'Mostrar / ocultar líneas de referencia', group: 'Visualización', keys: [] },
  { id: 'toggleLink', label: 'Enlazar / desenlazar viewports', group: 'Visualización', keys: [] },
  { id: 'toggleCine', label: 'Reproducir / pausar cine', group: 'Cine', keys: [] },
  { id: 'toggleCineControls', label: 'Mostrar / ocultar controles de cine', group: 'Cine', keys: [] },
  { id: 'resetWindowLevel', label: 'W/L original de la imagen', group: 'Window/Level Presets', keys: ['`'] },
  { id: 'toggleMeasurements', label: 'Abrir / cerrar panel de mediciones', group: 'Mediciones y PR', keys: [] },
  { id: 'clearAnnotations', label: 'Limpiar anotaciones de la imagen activa', group: 'Mediciones y PR', keys: [] },
  { id: 'undo', label: 'Deshacer última acción', group: 'Mediciones y PR', keys: ['Ctrl+Z'] },
  { id: 'redo', label: 'Rehacer última anotación', group: 'Mediciones y PR', keys: ['Ctrl+Y', 'Y'] },
  { id: 'deleteMeasurement', label: 'Eliminar mediciones seleccionadas', group: 'Mediciones y PR', keys: ['Delete', 'Backspace', 'NumpadDecimal'] },
  { id: 'savePresentationState', label: 'Guardar / actualizar Presentation State', group: 'Mediciones y PR', keys: ['Ctrl+S'] },
  { id: 'openHangingProtocols', label: 'Editor de Hanging protocols', group: 'Hanging protocols', keys: [] },
  { id: 'previousHangingStage', label: 'Etapa anterior del Hanging protocol', group: 'Hanging protocols', keys: [] },
  { id: 'nextHangingStage', label: 'Etapa siguiente del Hanging protocol', group: 'Hanging protocols', keys: [] },
  { id: 'toggleDownload', label: 'Mostrar / ocultar descargas', group: 'Ventanas', keys: [] },
  { id: 'openDicomDocuments', label: 'Documentos DICOM', group: 'Ventanas', keys: [] },
  { id: 'viewReport', label: 'Ver informe', group: 'Ventanas', keys: [] },
  { id: 'openPreferences', label: 'Preferencias', group: 'Ventanas', keys: [] },
  { id: 'about', label: 'Acerca del visor', group: 'Ventanas', keys: [] },
] as const;

const TOOL_LABELS: Record<ClinicalMouseTool, string> = {
  StackScroll: 'Recorrer imágenes (Stack)',
  Zoom: 'Zoom',
  Magnify: 'Lupa de aumento',
  WindowLevel: 'Window/Level',
  Pan: 'Pan · desplazar imagen',
  Length: 'Medir distancia',
  ArrowAnnotate: 'Anotar (flecha)',
  Angle: 'Medir ángulo',
  Probe: 'Sonda de valores de píxel',
  CircleROI: 'ROI circular',
  EllipticalROI: 'ROI elíptica',
  RectangleROI: 'ROI rectangular',
  Bidirectional: 'Bidireccional',
  SplineROI: 'Polígono ROI',
  PlanarFreehandROI: 'ROI a mano alzada',
};
const TOOL_DEFAULTS: Partial<Record<ClinicalMouseTool, string>> = {
  StackScroll: 'S', Zoom: 'Z', Magnify: 'M', WindowLevel: 'W', Pan: 'P', Angle: 'A',
};

export const PRESET_SHORTCUTS = [
  'preset1', 'preset2', 'preset3', 'preset4', 'preset5', 'preset6', 'preset7', 'preset8', 'preset9', 'preset10',
] as const;
export type ShortcutAction = typeof VIEWER_SHORTCUTS[number]['id'] | ClinicalMouseTool | typeof PRESET_SHORTCUTS[number];
export type ShortcutBindings = Record<ShortcutAction, readonly string[]>;

export const SHORTCUTS: readonly { id: ShortcutAction; label: string; group: string; keys: readonly string[] }[] = [
  ...VIEWER_SHORTCUTS,
  ...CLINICAL_MOUSE_TOOLS.map(id => ({ id, label: TOOL_LABELS[id], group: 'Herramientas', keys: TOOL_DEFAULTS[id] ? [TOOL_DEFAULTS[id]!] : [] })),
  ...PRESET_SHORTCUTS.map((id, index) => ({
    id, label: `W/L Preset ${index + 1} (${DEFAULT_WINDOW_PRESETS[index].name})`, group: 'Window/Level Presets',
    keys: [String((index + 1) % 10)],
  })),
];

const RESERVED_KEYS = ['Tab', 'Enter', 'ContextMenu', 'Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock', 'Dead', 'Process', 'Unidentified'];

export function defaultShortcutBindings(): ShortcutBindings {
  const bindings = {} as ShortcutBindings;
  for (const { id, keys } of SHORTCUTS) bindings[id] = [...keys];
  return bindings;
}

const PREVIOUS_DEFAULTS: Partial<Record<ShortcutAction, readonly string[]>> = {
  nextSeries: ['N'], previousSeries: ['E'], nextImage: [], previousImage: [],
  toggleOverlays: ['O'], invertColors: [], undo: ['Ctrl+Z', 'Z'],
  ...Object.fromEntries(CLINICAL_MOUSE_TOOLS.map(id => [id, []])),
};

export function normalizeShortcutBindings(raw: unknown, migratePreviousDefaults = false): ShortcutBindings {
  const defaults = defaultShortcutBindings();
  if (!raw || typeof raw !== 'object') return defaults;
  const stored = raw as Partial<Record<ShortcutAction, unknown>>;
  const assigned = new Set<string>();
  const missing: ShortcutAction[] = [];
  for (const { id } of SHORTCUTS) {
    const keys = stored[id];
    const isPreviousDefault = migratePreviousDefaults && PREVIOUS_DEFAULTS[id] !== undefined &&
      JSON.stringify(keys) === JSON.stringify(PREVIOUS_DEFAULTS[id]);
    if (isPreviousDefault || !Array.isArray(keys) || !keys.every(key => typeof key === 'string' && key.length > 0)) {
      missing.push(id);
      continue;
    }
    defaults[id] = [...new Set<string>(keys)].filter(key => {
      if (assigned.has(key)) return false;
      assigned.add(key);
      return true;
    });
  }
  for (const id of missing) {
    defaults[id] = defaults[id].filter(key => {
      if (assigned.has(key)) return false;
      assigned.add(key);
      return true;
    });
  }
  return defaults;
}

type ShortcutKeyEvent = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing'>;

export function shortcutFromEvent(event: ShortcutKeyEvent): string | null {
  if (event.isComposing || !event.key || RESERVED_KEYS.includes(event.key) || (event.shiftKey && event.key === 'F10')) return null;
  let key = event.key === ' ' ? 'Space' : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (event.code === 'NumpadDecimal') key = 'NumpadDecimal';
  else if (event.code === 'Delete' || ['Supr', 'Del'].includes(key)) key = 'Delete';
  return [
    ...(event.ctrlKey || event.metaKey ? ['Ctrl'] : []),
    ...(event.altKey ? ['Alt'] : []),
    ...(event.shiftKey ? ['Shift'] : []),
    key,
  ].join('+');
}

export function findShortcutAction(bindings: ShortcutBindings, key: string): ShortcutAction | undefined {
  return SHORTCUTS.find(({ id }) => bindings[id].includes(key))?.id;
}

export function formatShortcutKeys(keys: readonly string[]): string {
  const labels: Record<string, string> = {
    Delete: 'Supr', Backspace: 'Retroceso', NumpadDecimal: 'Decimal (tecl. num.)',
    Escape: 'Esc', Space: 'Espacio', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓',
    PageUp: 'Re Pág', PageDown: 'Av Pág', Home: 'Inicio', End: 'Fin',
  };
  return keys.map(key => labels[key] || key).join(' / ');
}
