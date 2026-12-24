import { useEffect, useRef, useState, type ReactNode } from 'react';
import { dicomWebService } from '../services/dicomWeb';
import { listDicomDocuments, extractEncapsulatedPdf, structuredReportText, type DicomDocument } from '../services/dicomDocuments';
import { flattenDicomTags } from '../services/dicomTags';
import { getPersonalizationAccessToken } from '../services/tokenHandoff';

export type AuxiliaryDialogKind = 'documents' | 'report' | 'about';

function ViewerDialog({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className="viewer-settings-dialog viewer-aux-dialog" aria-labelledby="viewer-aux-title"
    onCancel={event => { event.preventDefault(); onClose(); }}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}
    onKeyDown={event => event.stopPropagation()}>
    <div className="viewer-settings-content">
      <header className="viewer-settings-header">
        <h2 id="viewer-aux-title">{title}</h2>
        <button type="button" className="viewer-settings-close" onClick={onClose} aria-label="Cerrar">×</button>
      </header>
      <div className="viewer-aux-content">{children}</div>
    </div>
  </dialog>;
}

function DocumentsPanel({ studyUID }: { studyUID: string }) {
  const [items, setItems] = useState<DicomDocument[]>([]);
  const [selected, setSelected] = useState<DicomDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [file, setFile] = useState<{ url: string; type: 'pdf' | 'dicom' } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void listDicomDocuments(studyUID, controller.signal).then(list => {
      if (!controller.signal.aborted) setItems(list);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [studyUID]);

  useEffect(() => {
    if (!selected) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    setLoading(true); setError(''); setText(''); setFile(null);
    const { series, instance, kind } = selected;
    const load = async () => {
      if (kind === 'sr') {
        const dataset = await dicomWebService.getRawInstanceMetadata(studyUID, series.seriesInstanceUID, instance.sopInstanceUID, controller.signal);
        if (controller.signal.aborted) return;
        setText(structuredReportText(dataset) || flattenDicomTags(dataset).map(row => `${row.name}: ${row.value}`).join('\n'));
      } else {
        const buffer = await dicomWebService.retrieveDicomInstance(studyUID, series.seriesInstanceUID, instance.sopInstanceUID, controller.signal);
        if (controller.signal.aborted) return;
        const blob = kind === 'pdf' ? extractEncapsulatedPdf(buffer) : new Blob([buffer], { type: 'application/dicom' });
        objectUrl = URL.createObjectURL(blob);
        setFile({ url: objectUrl, type: kind });
      }
    };
    void load().catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [selected, studyUID]);

  return <div className="dicom-document-panel">
    <div className="dicom-document-list">
      {items.map(item => <button key={item.instance.sopInstanceUID} type="button"
        aria-pressed={selected === item} onClick={() => setSelected(item)}>
        <strong>{item.series.seriesDescription || `Serie ${item.series.seriesNumber}`}</strong>
        <small>{item.kind.toUpperCase()} · Instancia {item.instance.instanceNumber}</small>
      </button>)}
    </div>
    {loading && <p role="status">Cargando documentos DICOM…</p>}
    {error && <p role="alert" className="settings-save-error">{error}</p>}
    {!loading && !error && !items.length && <p>No hay documentos DICOM en este estudio.</p>}
    {text && <pre className="viewer-report-text">{text}</pre>}
    {file && <div className="dicom-document-reader">
      <a className="settings-save-btn" href={file.url} download={`documento.${file.type === 'pdf' ? 'pdf' : 'dcm'}`}>Descargar documento</a>
      {file.type === 'pdf' && <iframe title="Documento PDF DICOM" src={file.url} />}
    </div>}
  </div>;
}

function ReportPanel({ studyUID }: { studyUID: string }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const token = getPersonalizationAccessToken();
    if (!token) { setError('Abre el estudio desde NextRIS para consultar el informe.'); return; }
    void fetch(`/nextris-api/viewer/report/${encodeURIComponent(studyUID)}`, {
      headers: { Authorization: `Bearer ${token}` }, signal: controller.signal, cache: 'no-store',
    }).then(async response => {
      const payload = await response.json();
      if (!response.ok || !payload.success || !payload.data?.text) throw new Error(payload.message || 'Informe no disponible.');
      if (!controller.signal.aborted) setText(payload.data.text);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [studyUID]);
  if (error) return <p role="alert" className="settings-save-error">{error}</p>;
  return text ? <pre className="viewer-report-text">{text}</pre> : <p role="status">Cargando informe del estudio…</p>;
}

export default function ViewerAuxiliaryDialog({ kind, studyUID, onClose }: {
  kind: AuxiliaryDialogKind; studyUID: string; onClose: () => void;
}) {
  const title = kind === 'documents' ? 'Documentos DICOM' : kind === 'report' ? 'Informe del estudio' : 'Acerca del visor';
  return <ViewerDialog title={title} onClose={onClose}>
    {kind === 'documents' ? <DocumentsPanel studyUID={studyUID} /> :
      kind === 'report' ? <ReportPanel studyUID={studyUID} /> :
        <div className="viewer-about"><h3>NextViewer 5.0 Clinical</h3><p>Visor de imágenes médicas de NextRIS.</p></div>}
  </ViewerDialog>;
}
