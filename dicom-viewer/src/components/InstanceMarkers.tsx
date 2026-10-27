import type { DicomSeries } from '../types/dicom';
import { instanceProgressKey, type InstanceStatus, type SeriesInstanceProgress } from '../services/instanceProgress';

const statusLabels: Record<InstanceStatus, string> = {
  pending: 'No descargada', downloaded: 'Descargada', viewed: 'Vista',
};

export function InstanceMarkers({ studyUID, series, progress }: {
  studyUID: string;
  series: DicomSeries;
  progress: SeriesInstanceProgress;
}) {
  const entries = progress[instanceProgressKey(studyUID, series.seriesInstanceUID)];
  const count = entries?.length ?? (series.instances.length
    ? new Set(series.instances.map(instance => instance.sopInstanceUID)).size
    : series.numberOfInstances || 0);
  if (!count) return null;
  const viewed = entries?.filter(entry => entry.status === 'viewed').length || 0;
  const downloaded = entries?.filter(entry => entry.status === 'downloaded').length || 0;

  return (
    <div className="instance-markers" role="img"
      aria-label={`${count} instancias: ${count - viewed - downloaded} no descargadas, ${downloaded} descargadas, ${viewed} vistas`}
      title="Gris: no descargada · Morado: descargada · Verde: vista">
      <div className="instance-markers-track" style={{ minWidth: count * 3 - 1 }}>
        {Array.from({ length: count }, (_, index) => {
          const entry = entries?.[index];
          const status = entry?.status || 'pending';
          return <span key={entry?.sopInstanceUID || index} className={`instance-marker ${status}`}
            title={`Instancia ${entry?.instanceNumber || index + 1}: ${statusLabels[status]}`} />;
        })}
      </div>
    </div>
  );
}

export function InstanceMarkerLegend() {
  return <div className="instance-marker-legend" aria-label="Estado de las instancias">
    {(Object.entries(statusLabels) as Array<[InstanceStatus, string]>).map(([status, label]) => (
      <span key={status}><i className={`instance-marker ${status}`} aria-hidden="true" />{label}</span>
    ))}
  </div>;
}
