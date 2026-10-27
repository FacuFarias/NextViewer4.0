interface PriorStudyWarningProps {
  currentStudyInstanceUID: string;
  displayedStudyInstanceUID?: string;
  studyDate?: string;
  studyDescription?: string;
}

export default function PriorStudyWarning({
  currentStudyInstanceUID, displayedStudyInstanceUID, studyDate, studyDescription,
}: PriorStudyWarningProps) {
  if (!displayedStudyInstanceUID || displayedStudyInstanceUID === currentStudyInstanceUID) return null;
  const date = studyDate && /^\d{8}$/.test(studyDate)
    ? `${studyDate.slice(6, 8)}/${studyDate.slice(4, 6)}/${studyDate.slice(0, 4)}`
    : 'Fecha no disponible';

  return (
    <div className="prior-study-warning" role="status" aria-atomic="true">
      <span className="prior-study-warning-icon" aria-hidden="true">⚠</span>
      <div className="prior-study-warning-text">
        <strong>ESTUDIO PREVIO</strong>
        <span className="prior-study-warning-subtitle">NO ES EL ESTUDIO ACTUAL</span>
        <span className="prior-study-warning-details">
          {date}{studyDescription ? ` · ${studyDescription}` : ''}
        </span>
      </div>
    </div>
  );
}
