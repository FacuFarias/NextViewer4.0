import React, { useState } from 'react';
import { DicomStudy, DicomSeries } from '../types/dicom';
import { downloadSeriesAsZip, downloadStudyAsZip } from '../services/download';

interface DownloadButtonProps {
  study: DicomStudy;
  currentSeries: DicomSeries | null;
}

const DownloadButton: React.FC<DownloadButtonProps> = ({ study, currentSeries }) => {
  const [activeDownload, setActiveDownload] = useState<'study' | 'series' | null>(null);
  const [progress, setProgress] = useState({ current: 0, total: 0 });

  const handleDownloadSeries = async () => {
    if (!currentSeries) return;

    setActiveDownload('series');
    setProgress({ current: 0, total: currentSeries.instances.length });

    try {
      await downloadSeriesAsZip(
        study.studyInstanceUID,
        currentSeries,
        (current, total) => {
          setProgress({ current, total });
        }
      );
    } catch (error) {
      console.error('Download failed:', error);
      alert('Error al descargar la serie');
    } finally {
      setActiveDownload(null);
      setProgress({ current: 0, total: 0 });
    }
  };

  const handleDownloadAll = async () => {
    setActiveDownload('study');
    try {
      await downloadStudyAsZip(study);
    } catch (error) {
      console.error('Download failed:', error);
      alert('Error al descargar el estudio');
    } finally {
      setActiveDownload(null);
    }
  };

  return (
    <div className="download-section">
      <h4>Descargar</h4>

      <button
        type="button"
        className="download-btn download-btn-all"
        onClick={handleDownloadAll}
        disabled={activeDownload !== null}
      >
        {activeDownload === 'study' ? (
          <>
            <span className="download-spinner" aria-hidden="true" />
            <span role="status">Descargando estudio completo…</span>
          </>
        ) : 'Estudio completo'}
      </button>

      {!!currentSeries?.instances.length && (
        <button
          type="button"
          className="download-btn"
          onClick={handleDownloadSeries}
          disabled={activeDownload !== null}
        >
          {activeDownload === 'series' ? (
            <>
              <span className="download-spinner"></span>
              Descargando... {progress.current}/{progress.total}
            </>
          ) : (
            <>
              📥 Serie actual ({currentSeries.instances.length} imgs)
            </>
          )}
        </button>
      )}

      {activeDownload === 'series' && (
        <div className="download-progress">
          <div 
            className="download-progress-bar"
            style={{ width: `${progress.total ? (progress.current / progress.total) * 100 : 0}%` }}
          />
        </div>
      )}
    </div>
  );
};

export default DownloadButton;
