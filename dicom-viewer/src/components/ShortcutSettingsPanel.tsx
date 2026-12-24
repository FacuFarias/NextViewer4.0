import { useState, type KeyboardEvent } from 'react';
import {
  defaultShortcutBindings, findShortcutAction, formatShortcutKeys, shortcutFromEvent, SHORTCUTS, PRESET_SHORTCUTS,
  type ShortcutAction, type ShortcutBindings,
} from '../services/keyboardShortcuts';
import { CLINICAL_MOUSE_TOOLS, type ClinicalMouseTool } from '../types/tools';
import type { WindowPreset } from '../services/windowLevelPresets';

interface Props {
  bindings: ShortcutBindings;
  onChange: (bindings: ShortcutBindings) => void;
  canSavePresentationState: boolean;
  annotationsEnabled: boolean;
  mprEnabled: boolean;
  disabled: boolean;
  presets: WindowPreset[];
}

const annotationTools = CLINICAL_MOUSE_TOOLS.filter(tool =>
  !['StackScroll', 'Zoom', 'Magnify', 'WindowLevel', 'Pan'].includes(tool),
);

export default function ShortcutSettingsPanel({
  bindings, onChange, canSavePresentationState, annotationsEnabled, mprEnabled, disabled, presets,
}: Props) {
  const [recording, setRecording] = useState<ShortcutAction | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const definitions = SHORTCUTS.map(definition => {
    const index = PRESET_SHORTCUTS.findIndex(id => id === definition.id);
    return index < 0 ? definition : { ...definition, label: `W/L Preset ${index + 1} (${presets[index].name})` };
  }).filter(({ id, label }) =>
    label.toLowerCase().includes(query.trim().toLowerCase()) &&
    (canSavePresentationState || id !== 'savePresentationState') &&
    (mprEnabled || id !== 'toggleMpr') &&
    (annotationsEnabled || !annotationTools.includes(id as ClinicalMouseTool)),
  );
  const groups = [...new Set(definitions.map(({ group }) => group))];

  const recordKey = (event: KeyboardEvent<HTMLButtonElement>, action: ShortcutAction) => {
    if (recording !== action || event.key === 'Tab') return;
    event.preventDefault();
    event.stopPropagation();
    const key = shortcutFromEvent(event.nativeEvent);
    if (!key) return;
    const conflict = findShortcutAction(bindings, key);
    if (conflict && conflict !== action) {
      setError(`${formatShortcutKeys([key])} ya está asignado a «${SHORTCUTS.find(({ id }) => id === conflict)?.label}».`);
      return;
    }
    onChange({ ...bindings, [action]: [key] });
    setRecording(null);
    setError('');
  };

  return (
    <div className="shortcut-settings">
      <div className="settings-panel-heading">
        <h3>Short keys</h3>
        <p>Selecciona un atajo y pulsa una tecla o combinación. Guarda las preferencias para aplicar los cambios.</p>
        <button type="button" className="shortcut-reset" disabled={disabled} onClick={() => {
          onChange(defaultShortcutBindings());
          setRecording(null);
          setError('');
        }}>Restaurar predeterminados</button>
        <input type="search" className="shortcut-search" placeholder="Buscar función…" aria-label="Buscar atajos"
          value={query} onChange={event => setQuery(event.target.value)} />
      </div>
      {groups.map(group => (
        <section key={group} className="shortcut-group">
          <h4>{group}</h4>
          {definitions.filter(definition => definition.group === group).map(({ id, label }) => (
            <div className="shortcut-setting-row" key={id}>
              <span>{label}</span>
              <div className="shortcut-setting-controls">
                <button type="button"
                  className={recording === id ? 'shortcut-key-button recording' : 'shortcut-key-button'}
                  aria-label={`Cambiar atajo de ${label}`}
                  aria-pressed={recording === id}
                  disabled={disabled}
                  onClick={() => {
                    setRecording(id);
                    setError('');
                  }}
                  onBlur={() => { setRecording(null); setError(''); }}
                  onKeyDown={event => recordKey(event, id)}
                >{recording === id ? 'Pulsa una tecla…' : formatShortcutKeys(bindings[id]) || 'Sin asignar'}</button>
                <button type="button" className="shortcut-clear"
                  disabled={disabled || !bindings[id].length} title="Quitar asignación"
                  aria-label={`Quitar atajo de ${label}`}
                  onClick={() => onChange({ ...bindings, [id]: [] })}
                >×</button>
              </div>
              {recording === id && error && <p className="shortcut-error" role="alert">{error}</p>}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
