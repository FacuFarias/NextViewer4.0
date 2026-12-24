export interface WindowPreset {
  name: string;
  width: number;
  center: number;
  modalities: string[];
}

// Existing clinical defaults plus the editable liver window and numbered slots.
export const DEFAULT_WINDOW_PRESETS: readonly WindowPreset[] = [
  { name: 'Tejido blando', width: 400, center: 40, modalities: ['CT', 'MR'] },
  { name: 'Pulmón', width: 1500, center: -600, modalities: ['CT'] },
  { name: 'Hígado', width: 150, center: 70, modalities: ['CT'] },
  { name: 'Hueso', width: 2000, center: 300, modalities: ['CT'] },
  { name: 'Cerebro', width: 80, center: 40, modalities: ['CT', 'MR'] },
  { name: 'Subdural', width: 200, center: 75, modalities: ['CT'] },
  { name: 'Hematoma', width: 200, center: 50, modalities: ['CT'] },
  { name: 'Tórax RX', width: 2500, center: 500, modalities: ['DX', 'CR'] },
  { name: 'Mamografía', width: 4000, center: 2000, modalities: ['MG'] },
  { name: 'Genérico', width: 4096, center: 2048, modalities: [] },
];

export const ADDITIONAL_WINDOW_PRESETS: readonly WindowPreset[] = [
  { name: 'Abdomen', width: 400, center: 40, modalities: ['CT'] },
  { name: 'Rodilla MR', width: 2000, center: 1000, modalities: ['MR'] },
  { name: 'Cerebro MR', width: 800, center: 400, modalities: ['MR'] },
];

export function defaultWindowPresets(): WindowPreset[] {
  return DEFAULT_WINDOW_PRESETS.map(preset => ({ ...preset, modalities: [...preset.modalities] }));
}

export function normalizeWindowPresets(raw: unknown): WindowPreset[] {
  const defaults = defaultWindowPresets();
  if (!Array.isArray(raw)) return defaults;
  return defaults.map((preset, index) => {
    const entry = raw[index];
    if (!entry || typeof entry.name !== 'string' || !entry.name.trim() ||
        !Number.isFinite(entry.width) || entry.width <= 0 || !Number.isFinite(entry.center) ||
        !Array.isArray(entry.modalities) || !entry.modalities.every((value: unknown) => typeof value === 'string')) return preset;
    return { name: entry.name, width: entry.width, center: entry.center, modalities: entry.modalities };
  });
}
