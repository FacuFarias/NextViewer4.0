import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';

export type SettingsTabId = 'general' | 'dicom-tags' | 'hanging-protocols' | 'short-keys' | 'window-presets';

interface SettingsTab {
  id: SettingsTabId;
  label: string;
  content: ReactNode;
}

interface ViewerSettingsModalProps {
  open: boolean;
  onClose: () => void;
  tabs: SettingsTab[];
  activeTab: SettingsTabId;
  onTabChange: (tab: SettingsTabId) => void;
  footer: ReactNode;
  saving: boolean;
}

export default function ViewerSettingsModal({ open, onClose, tabs, activeTab, onTabChange, footer, saving }: ViewerSettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const selectedTab = tabs.some(tab => tab.id === activeTab) ? activeTab : 'general';

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;

    dialog.showModal();
    return () => dialog.close();
  }, [open]);

  const handleTabKeys = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
      : event.key === 'ArrowDown' ? (index + 1) % tabs.length
      : event.key === 'ArrowUp' ? (index + tabs.length - 1) % tabs.length : -1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const nextTab = tabs[nextIndex].id;
    onTabChange(nextTab);
    document.getElementById(`settings-tab-${nextTab}`)?.focus();
  };

  return (
    <dialog
      id="viewer-settings-dialog"
      ref={dialogRef}
      className="viewer-settings-dialog"
      aria-labelledby="viewer-settings-title"
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      onKeyDown={event => event.stopPropagation()}
    >
      <div className="viewer-settings-content">
        <header className="viewer-settings-header">
          <h2 id="viewer-settings-title">Configuración del visor</h2>
          <button type="button" className="viewer-settings-close" disabled={saving} onClick={onClose} aria-label="Cerrar configuración">×</button>
        </header>
        <div className="viewer-settings-body">
          <nav className="viewer-settings-tabs" role="tablist" aria-label="Secciones de configuración" aria-orientation="vertical">
            {tabs.map((tab, index) => (
              <button key={tab.id} type="button" role="tab"
                id={`settings-tab-${tab.id}`}
                aria-controls={`settings-panel-${tab.id}`}
                aria-selected={selectedTab === tab.id}
                tabIndex={selectedTab === tab.id ? 0 : -1}
                onClick={() => onTabChange(tab.id)}
                onKeyDown={event => handleTabKeys(event, index)}
              >{tab.label}</button>
            ))}
          </nav>
          {tabs.map(tab => (
            <section key={tab.id}
              className="viewer-settings-panel"
              id={`settings-panel-${tab.id}`}
              role="tabpanel"
              aria-labelledby={`settings-tab-${tab.id}`}
              hidden={selectedTab !== tab.id}
            >{tab.content}</section>
          ))}
        </div>
        <footer className="viewer-settings-footer">{footer}</footer>
      </div>
    </dialog>
  );
}
