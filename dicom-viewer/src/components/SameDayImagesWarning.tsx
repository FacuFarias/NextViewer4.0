import type { RelatedImagesContext } from '../services/tokenHandoff';

export default function SameDayImagesWarning({ context }: { context: RelatedImagesContext }) {
  const date = /^\d{8}$/.test(context.study_date)
    ? `${context.study_date.slice(6, 8)}/${context.study_date.slice(4, 6)}/${context.study_date.slice(0, 4)}`
    : context.study_date;
  return (
    <div className="same-day-images-warning" role="alert">
      <span className="same-day-images-warning-icon" aria-hidden="true">⚠</span>
      <div>
        <strong>Imágenes coincidentes</strong>
        <div>Las imágenes corresponden al mismo paciente y fecha, pero pueden pertenecer a otro estudio.</div>
        <div className="same-day-images-warning-details">
          Orden solicitada: {context.requested_accession || 'Sin accession'}
          {' · '}Imágenes abiertas: {context.source_accession || 'Sin accession'}
          {date && ` · ${date}`}
          {context.study_description && ` · ${context.study_description}`}
        </div>
      </div>
    </div>
  );
}
