import React, { useState } from 'react';
import type { ViewerMeasurement } from '../hooks/useDicomViewer';
import type { PresentationState } from '../types/presentationState';

interface MeasurementsPanelProps {
  measurements: ViewerMeasurement[];
  currentImageIndex: number;
  onMeasurementSelect: (measurement: ViewerMeasurement) => void;
  onMeasurementRemove: (annotationUID: string) => void;
  deleteShortcut: string;
  presentationStates?: PresentationState[];
  activeSopInstanceUID?: string;
  activeFrameNumber?: number;
  activePresentationStateUID?: string | null;
  onPresentationStateApply?: (state: PresentationState | null) => void;
  onPresentationStateSave?: (previous?: PresentationState) => Promise<void>;
  onPresentationStateDelete?: (state: PresentationState) => Promise<void>;
  isSavingPresentationState: boolean;
}

const measurementStatusLabels = {
  saved: 'Guardada en PR',
  modified: 'Cambios sin guardar',
  unsaved: 'Sin guardar',
};

const MeasurementsPanel: React.FC<MeasurementsPanelProps> = ({
  measurements,
  currentImageIndex,
  onMeasurementSelect,
  onMeasurementRemove, deleteShortcut,
  presentationStates = [], activeSopInstanceUID, activeFrameNumber, activePresentationStateUID,
  onPresentationStateApply, onPresentationStateSave, onPresentationStateDelete, isSavingPresentationState,
}) => {
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const visiblePresentationStates = presentationStates.filter(item => item.referencedSopInstanceUID === activeSopInstanceUID &&
    (!item.referencedFrameNumber || item.referencedFrameNumber === activeFrameNumber));
  const activePresentation = visiblePresentationStates.find(item => item.sopInstanceUID === activePresentationStateUID);
  const busy = isSavingPresentationState || deleting !== null;
  const deletePR = async (item: PresentationState) => {
    if (!onPresentationStateDelete || deleting || !window.confirm(`¿Eliminar el PR de ${item.authorName || 'Autor no registrado'}?`)) return;
    setDeleting(item.sopInstanceUID);
    setDeleteError('');
    try { await onPresentationStateDelete(item); }
    catch (error) { setDeleteError(error instanceof Error ? error.message : 'No se pudo eliminar el PR.'); }
    finally { setDeleting(null); }
  };
  return (
  <section className="measurements-panel" aria-label="Mediciones realizadas">
    <div className="measurements-panel-header">
      <span>Mediciones</span>
      <span className="measurements-panel-count">{measurements.length}</span>
    </div>
    {measurements.length === 0 ? (
      <p className="measurements-empty">Las medidas que realices aparecerán aquí.{deleteShortcut && ` Selecciona una y pulsa ${deleteShortcut} para eliminarla.`}</p>
    ) : (
      <div className="measurements-list">
        {measurements.map(measurement => (
          <div
            key={measurement.annotationUID}
            className={`measurement-item${measurement.selected ? ' selected' : ''}${measurement.imageIndex === currentImageIndex ? ' active' : ''}`}
          >
            <button
              type="button"
              className="measurement-select-btn"
              onClick={() => onMeasurementSelect(measurement)}
              title="Seleccionar medida"
              aria-pressed={measurement.selected}
            >
              <span className="measurement-tool-name">
                <span className="measurement-color" style={{ backgroundColor: measurement.color }} />
                {measurement.label}
              </span>
              <span className="measurement-details">
                {measurement.imageIndex >= 0 ? `Imagen ${measurement.imageIndex + 1}` : 'Otra imagen'}
              </span>
              <span className="measurement-value">{measurement.value}</span>
              <span className={`measurement-status-label ${measurement.presentationStatus}`}>
                {measurementStatusLabels[measurement.presentationStatus]}
              </span>
            </button>
            <button
              type="button"
              className="measurement-delete-btn"
              onClick={() => onMeasurementRemove(measurement.annotationUID)}
              title="Eliminar medida"
              aria-label={`Eliminar ${measurement.label}`}
            >
              ×
            </button>
          </div>
        ))}
      </div>
    )}
    {onPresentationStateSave && <section className="presentation-state-panel" aria-label="Presentation States">
      <div className="measurements-panel-header"><span>Presentation State</span><span className="measurements-panel-count">{visiblePresentationStates.length}</span></div>
      <div className="presentation-state-actions">
        <button type="button" className="measurement-save-btn" onClick={() => void onPresentationStateSave()} disabled={busy || !activeSopInstanceUID}>
          {activePresentation?.canUpdate ? 'Guardar PR nuevo' : 'Guardar PR'}
        </button>
        {activePresentation?.canUpdate && <button type="button" className="measurement-save-btn" disabled={busy}
          onClick={() => void onPresentationStateSave(activePresentation)}>Actualizar PR</button>}
        {isSavingPresentationState && <span role="status" className="measurement-details">Guardando…</span>}
      </div>
      {visiblePresentationStates.map(item => (
        <div key={item.sopInstanceUID} className="presentation-state-row">
          <button type="button" className={`presentation-state-item${item.sopInstanceUID === activePresentationStateUID ? ' active' : ''}`}
            disabled={busy} onClick={() => onPresentationStateApply?.(item)}>
            <span>{item.creationDate.replace(/^(\d{4})(\d{2})(\d{2})$/, '$3/$2/$1')} {item.creationTime.slice(0, 6).replace(/^(\d{2})(\d{2})(\d{2})$/, '$1:$2:$3')}</span>
            <span className="presentation-state-author">{item.authorName || 'Autor no registrado'}</span>
          </button>
          {item.canDelete && onPresentationStateDelete && <button type="button" className="presentation-state-delete"
            disabled={busy} onClick={() => void deletePR(item)}
            title="Eliminar PR" aria-label={`Eliminar PR de ${item.authorName || 'Autor no registrado'} del ${item.creationDate} ${item.creationTime}`}>
            {deleting === item.sopInstanceUID ? '…' : '×'}
          </button>}
        </div>
      ))}
      {deleteError && <p className="presentation-state-error" role="alert">{deleteError}</p>}
      {activePresentation && <button type="button" className="presentation-state-item" disabled={busy}
        onClick={() => onPresentationStateApply?.(null)}>Vista original</button>}
    </section>}
  </section>
);
};

export default MeasurementsPanel;
