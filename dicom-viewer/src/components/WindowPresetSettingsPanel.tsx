import { defaultWindowPresets, type WindowPreset } from '../services/windowLevelPresets';
import { formatShortcutKeys, PRESET_SHORTCUTS, type ShortcutBindings } from '../services/keyboardShortcuts';

interface Props {
  presets: WindowPreset[];
  shortcuts: ShortcutBindings;
  onChange: (presets: WindowPreset[]) => void;
  disabled: boolean;
}

export default function WindowPresetSettingsPanel({ presets, shortcuts, onChange, disabled }: Props) {
  const update = (index: number, patch: Partial<WindowPreset>) =>
    onChange(presets.map((preset, slot) => slot === index ? { ...preset, ...patch } : preset));
  return (
    <div className="window-preset-settings">
      <div className="settings-panel-heading">
        <h3>Window/Level Presets</h3>
        <p>Configura los diez presets numerados disponibles para los atajos y el control Window/Level.</p>
        <button type="button" className="shortcut-reset" disabled={disabled}
          onClick={() => onChange(defaultWindowPresets())}>Restaurar predeterminados</button>
      </div>
      {presets.map((preset, index) => (
        <fieldset className="window-preset-editor" key={index} disabled={disabled}>
          <legend>Preset {index + 1} · {formatShortcutKeys(shortcuts[PRESET_SHORTCUTS[index]]) || 'Sin atajo'}</legend>
          <label>Nombre<input value={preset.name} maxLength={80} onChange={event => update(index, { name: event.target.value })} /></label>
          <label>Window<input type="number" min={1} max={1000000} value={preset.width}
            onChange={event => update(index, { width: Number(event.target.value) })} /></label>
          <label>Level<input type="number" min={-1000000} max={1000000} value={preset.center}
            onChange={event => update(index, { center: Number(event.target.value) })} /></label>
          <label>Modalidad<select value={preset.modalities.join(',')}
            onChange={event => update(index, { modalities: event.target.value ? event.target.value.split(',') : [] })}>
            <option value="">Todas</option>
            {['CT', 'MR', 'CR', 'DX', 'MG', 'US', 'XA', 'RF', 'NM', 'PT', 'SC', 'OT', 'CT,MR', 'DX,CR'].map(value => (
              <option key={value} value={value}>{value.replace(',', ' / ')}</option>
            ))}
          </select></label>
        </fieldset>
      ))}
    </div>
  );
}
