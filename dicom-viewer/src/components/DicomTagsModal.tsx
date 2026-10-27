import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { dicomWebService } from '../services/dicomWeb';
import { filterDicomTags, flattenDicomTags } from '../services/dicomTags';
import type { DicomTagRow, DicomTagsTarget } from '../types/dicomTags';

const PAGE_SIZE = 100;

interface Props { target: DicomTagsTarget; onClose: () => void }

export default function DicomTagsModal({ target, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState<DicomTagRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  const search = useDeferredValue(query);
  const [page, setPage] = useState(0);
  const filtered = useMemo(() => filterDicomTags(rows, search), [rows, search]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleRows = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  useEffect(() => {
    const dialog = dialogRef.current!;
    const previouslyFocused = document.activeElement;
    dialog.showModal();
    searchRef.current?.focus();
    return () => {
      dialog.close();
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) previouslyFocused.focus();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setRows([]);
    setError(null);
    void dicomWebService.getRawInstanceMetadata(
      target.studyInstanceUID, target.seriesInstanceUID, target.sopInstanceUID, controller.signal,
    ).then(dataset => {
      if (!controller.signal.aborted) setRows(flattenDicomTags(dataset));
    }).catch(loadError => {
      if (!controller.signal.aborted) {
        setError(loadError instanceof Error ? loadError.message : 'No se pudieron cargar los tags DICOM.');
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [target.studyInstanceUID, target.seriesInstanceUID, target.sopInstanceUID, retry]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [currentPage, search]);

  return (
    <dialog
      ref={dialogRef}
      className="dicom-tags-dialog"
      aria-labelledby="dicom-tags-title"
      aria-describedby="dicom-tags-description"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <div className="dicom-tags-content">
        <header className="dicom-tags-header">
          <div><h2 id="dicom-tags-title">DICOM tags</h2><p id="dicom-tags-description">{target.description}</p></div>
          <button type="button" className="dicom-tags-close" onClick={onClose} aria-label="Cerrar DICOM tags">×</button>
        </header>
        <div className="dicom-tags-search">
          <label htmlFor="dicom-tags-query">Buscar por tag, nombre o valor</label>
          <input ref={searchRef} id="dicom-tags-query" type="search" value={query} placeholder="Ej.: 001021B0, AdditionalPatientHistory, contraste…"
            onChange={event => { setQuery(event.target.value); setPage(0); }} />
          {!loading && !error && <span role="status">{filtered.length} de {rows.length} atributos</span>}
        </div>
        {loading && <p className="dicom-tags-message" role="status">Cargando tags DICOM…</p>}
        {error && <div className="dicom-tags-message"><p role="alert">{error}</p><button type="button" onClick={() => setRetry(value => value + 1)}>Reintentar</button></div>}
        {!loading && !error && <>
          <div ref={scrollRef} className="dicom-tags-table-container" tabIndex={0} aria-label="Listado de tags DICOM">
            <table className="dicom-tags-table">
              <thead><tr><th scope="col">Tag</th><th scope="col">Nombre</th><th scope="col">VR</th><th scope="col">Valor</th></tr></thead>
              <tbody>
                {visibleRows.map(row => <tr key={row.path}>
                  <td><code>{row.tag}</code>{row.depth > 0 && <small className="dicom-tags-path">{row.path}</small>}</td>
                  <td>{row.name}</td><td><code>{row.vr}</code></td><td className="dicom-tags-value">{row.value}</td>
                </tr>)}
                {!visibleRows.length && <tr><td colSpan={4}>{rows.length ? 'No hay tags que coincidan con la búsqueda.' : 'La imagen no contiene atributos disponibles.'}</td></tr>}
              </tbody>
            </table>
          </div>
          <footer className="dicom-tags-footer">
            <span>Página {currentPage + 1} de {pageCount}</span>
            <div><button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Anterior</button>
              <button type="button" disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)}>Siguiente</button></div>
          </footer>
        </>}
      </div>
    </dialog>
  );
}
