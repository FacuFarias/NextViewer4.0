import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ClinicalViewportState } from '../types/dicom';
import type { ViewportLink } from '../services/viewportLinks';
import { IconLink } from './Icons';

interface Props {
  viewports: ClinicalViewportState[];
  activeViewportId: string;
  links: ViewportLink[];
  onToggleLink: (leftId: string, rightId: string) => void;
  mobile?: boolean;
}

export default function ViewportLinkControls({ viewports, activeViewportId, links, onToggleLink, mobile = false }: Props) {
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const active = viewports.find(viewport => viewport.id === activeViewportId && viewport.isLoaded);
  const candidates = viewports.filter(viewport => viewport.id !== activeViewportId && viewport.isLoaded && (viewport.series?.instances.length || 0) > 1);
  const link = links.find(item => item.leftId === activeViewportId || item.rightId === activeViewportId);
  const partnerId = link && (link.leftId === activeViewportId ? link.rightId : link.leftId);
  const target = candidates.find(viewport => viewport.id === choices[activeViewportId]) ||
    candidates.find(viewport => viewport.id === partnerId) || candidates[0];
  const targetLinked = Boolean(link && target?.id === partnerId);

  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target) && !popupRef.current?.contains(event.target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', outside);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('mousedown', outside);
      window.removeEventListener('keydown', escape);
    };
  }, [open]);

  if (!active || !candidates.length || (active.series?.instances.length || 0) < 2) return null;
  const popup = <div ref={popupRef} className={`viewport-link-popup${mobile ? ' viewport-link-popup-mobile' : ''}`} role="group" aria-label="Link de viewports">
    <strong>Scroll enlazado · Viewport {active.slot + 1}</strong>
    <label>
      Enlazar con
      <select aria-label="Viewport destino del Link" value={target?.id || ''}
        onChange={event => setChoices(previous => ({ ...previous, [activeViewportId]: event.target.value }))}>
        {candidates.map(viewport => <option key={viewport.id} value={viewport.id}>
          Viewport {viewport.slot + 1} · Serie {viewport.series?.seriesNumber} · {viewport.series?.seriesDescription || 'Sin descripción'}
        </option>)}
      </select>
    </label>
    <p>{targetLinked ? `Link ${link?.automatic ? 'automático en RM' : 'manual'} activo. Ambos viewports se desplazan juntos.` :
      'Enlaza estos dos viewports para desplazarlos juntos. Cada viewport puede tener un compañero.'}</p>
    <button type="button" className="viewport-link-action" onClick={() => {
      if (target) onToggleLink(activeViewportId, target.id);
      setOpen(false);
    }}>{targetLinked ? 'Desenlazar' : 'Enlazar'}</button>
  </div>;
  return (
    <div ref={containerRef} className="viewport-link-controls">
      <button type="button" className={`toolbar-sync-btn${link ? ' active' : ''}`}
        onClick={() => setOpen(value => !value)} aria-label="Configurar Link de viewports"
        aria-expanded={open} title="Enlazar el scroll de dos viewports">
        <IconLink className="annotation-icon" />
        <span className="toolbar-button-label">Link</span><span className="toolbar-toggle-state">{link ? 'ON' : 'OFF'}</span>
      </button>
      {open && (mobile ? createPortal(popup, document.body) : popup)}
    </div>
  );
}
