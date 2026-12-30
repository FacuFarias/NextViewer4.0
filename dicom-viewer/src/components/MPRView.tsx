import React, { useEffect, useRef, useCallback, useState } from 'react';
import { RenderingEngine, Enums, volumeLoader, cache, setVolumesForViewports } from '@cornerstonejs/core';
import * as cornerstoneTools from '@cornerstonejs/tools';
import { DicomSeries } from '../types/dicom';
import type { ClinicalMouseTool, MouseToolBindings, ViewerMouseBindings } from '../types/tools';
import ViewportDisplayOverlay from './ViewportDisplayOverlay';
import { applyMouseToolBindings, setupToolGroup } from '../services/cornerstone';
import { dicomWebService } from '../services/dicomWeb';
import PriorStudyWarning from './PriorStudyWarning';

interface MPRViewProps {
  studyInstanceUID: string;
  currentStudyInstanceUID: string;
  studyDate?: string;
  studyDescription?: string;
  series: DicomSeries;
  mouseToolBindings: ViewerMouseBindings;
  shiftMouseToolBindings: MouseToolBindings;
  imageMenuEvents: React.HTMLAttributes<HTMLDivElement>;
  onToolChange: (tool: ClinicalMouseTool) => void;
  onViewportSelect: (id: string) => void;
  selectedViewportId: string | null;
  showScale: boolean;
  onBack: () => void;
  embedded?: boolean;
}

export const AXIAL_VIEWPORT_ID = 'mpr-axial';
export const SAGITTAL_VIEWPORT_ID = 'mpr-sagittal';
export const CORONAL_VIEWPORT_ID = 'mpr-coronal';
const TOOL_GROUP_ID = 'mpr-tool-group';

type ViewportId = 'axial' | 'sagittal' | 'coronal';

const MPRView: React.FC<MPRViewProps> = ({
  studyInstanceUID,
  currentStudyInstanceUID,
  studyDate,
  studyDescription,
  series,
  mouseToolBindings,
  shiftMouseToolBindings,
  imageMenuEvents,
  onToolChange,
  onViewportSelect,
  selectedViewportId,
  showScale,
  onBack,
  embedded = false,
}) => {
  const axialRef = useRef<HTMLDivElement>(null);
  const sagittalRef = useRef<HTMLDivElement>(null);
  const coronalRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const renderingEngineRef = useRef<RenderingEngine | null>(null);
  const resizeFrameRef = useRef<number | null>(null);
  const toolGroupRef = useRef<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [maximizedViewport, setMaximizedViewport] = useState<ViewportId | null>(null);
  const activeTool = mouseToolBindings.primary;
  const mouseBindingsRef = useRef(mouseToolBindings);
  const shiftBindingsRef = useRef(shiftMouseToolBindings);

  useEffect(() => {
    mouseBindingsRef.current = mouseToolBindings;
    shiftBindingsRef.current = shiftMouseToolBindings;
    if (toolGroupRef.current) applyMouseToolBindings(toolGroupRef.current, mouseBindingsRef.current, shiftBindingsRef.current);
  }, [mouseToolBindings, shiftMouseToolBindings]);

  const scheduleResize = useCallback(() => {
    if (resizeFrameRef.current !== null) window.cancelAnimationFrame(resizeFrameRef.current);
    resizeFrameRef.current = window.requestAnimationFrame(() => {
      resizeFrameRef.current = null;
      renderingEngineRef.current?.resize();
    });
  }, []);

  const handleDoubleClick = useCallback((viewportId: ViewportId) => {
    setMaximizedViewport(prev => prev === viewportId ? null : viewportId);
    
    setTimeout(() => {
      if (renderingEngineRef.current) {
        renderingEngineRef.current.resize();
      }
    }, 100);
  }, []);

  const initMPR = useCallback(async () => {
    if (!axialRef.current || !sagittalRef.current || !coronalRef.current) {
      return;
    }

    try {
      setIsLoading(true);
      setError(null);

      const { CrosshairsTool, ToolGroupManager } = cornerstoneTools;

      const renderingEngineId = 'mpr-rendering-engine';
      const renderingEngine = new RenderingEngine(renderingEngineId);
      renderingEngineRef.current = renderingEngine;

      const imageIds = [...series.instances]
        .sort((a, b) => (a.instanceNumber || 0) - (b.instanceNumber || 0))
        .map((instance) => {
          const imageUrl = dicomWebService.getInstanceWadoUriUrl(
            studyInstanceUID,
            series.seriesInstanceUID,
            instance.sopInstanceUID
          );
          return `wadouri:${imageUrl}`;
        });

      const volumeId = `cornerstoneStreamingImageVolume:mpr-${series.seriesInstanceUID}`;

      const volume = await volumeLoader.createAndCacheVolume(volumeId, {
        imageIds,
      });

      await volume.load();

      const viewportInputs = [
        {
          viewportId: AXIAL_VIEWPORT_ID,
          element: axialRef.current,
          type: Enums.ViewportType.ORTHOGRAPHIC,
          defaultOptions: {
            orientation: Enums.OrientationAxis.AXIAL,
          },
        },
        {
          viewportId: SAGITTAL_VIEWPORT_ID,
          element: sagittalRef.current,
          type: Enums.ViewportType.ORTHOGRAPHIC,
          defaultOptions: {
            orientation: Enums.OrientationAxis.SAGITTAL,
          },
        },
        {
          viewportId: CORONAL_VIEWPORT_ID,
          element: coronalRef.current,
          type: Enums.ViewportType.ORTHOGRAPHIC,
          defaultOptions: {
            orientation: Enums.OrientationAxis.CORONAL,
          },
        },
      ];

      renderingEngine.setViewports(viewportInputs);

      ToolGroupManager.destroyToolGroup(TOOL_GROUP_ID);
      const toolGroup = ToolGroupManager.createToolGroup(TOOL_GROUP_ID);
      toolGroupRef.current = toolGroup;

      if (toolGroup) {
        setupToolGroup(toolGroup, [AXIAL_VIEWPORT_ID, SAGITTAL_VIEWPORT_ID, CORONAL_VIEWPORT_ID],
          renderingEngineId, mouseBindingsRef.current, shiftBindingsRef.current);
        toolGroup.addTool(CrosshairsTool.toolName);
        toolGroup.setToolActive(CrosshairsTool.toolName, {
          bindings: [{ mouseButton: cornerstoneTools.Enums.MouseBindings.Primary, modifierKey: cornerstoneTools.Enums.KeyboardBindings.Ctrl }],
        });
      }

      await setVolumesForViewports(
        renderingEngine,
        [{ volumeId }],
        [AXIAL_VIEWPORT_ID, SAGITTAL_VIEWPORT_ID, CORONAL_VIEWPORT_ID]
      );

      renderingEngine.renderViewports([
        AXIAL_VIEWPORT_ID,
        SAGITTAL_VIEWPORT_ID,
        CORONAL_VIEWPORT_ID,
      ]);

      setIsLoading(false);
    } catch (err) {
      console.error('Failed to initialize MPR:', err);
      setError(err instanceof Error ? err.message : 'Failed to initialize MPR');
      setIsLoading(false);
    }
  }, [studyInstanceUID, series]);

  useEffect(() => {
    initMPR();

    return () => {
      if (toolGroupRef.current) {
        cornerstoneTools.ToolGroupManager.destroyToolGroup(TOOL_GROUP_ID);
        toolGroupRef.current = null;
      }
      if (renderingEngineRef.current) {
        renderingEngineRef.current.destroy();
        renderingEngineRef.current = null;
      }
      if (resizeFrameRef.current !== null) window.cancelAnimationFrame(resizeFrameRef.current);
      try {
        cache.removeVolumeLoadObject(`cornerstoneStreamingImageVolume:mpr-${series.seriesInstanceUID}`);
      } catch {
        // Ignore
      }
    };
  }, [initMPR, series.seriesInstanceUID]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(scheduleResize);
    const visualViewport = window.visualViewport;
    observer.observe(container);
    window.addEventListener('resize', scheduleResize);
    window.addEventListener('orientationchange', scheduleResize);
    visualViewport?.addEventListener('resize', scheduleResize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', scheduleResize);
      window.removeEventListener('orientationchange', scheduleResize);
      visualViewport?.removeEventListener('resize', scheduleResize);
    };
  }, [scheduleResize]);

  const getViewportClass = (viewportId: ViewportId) => {
    const base = `mpr-viewport-container${selectedViewportId === `mpr-${viewportId}` ? ' active' : ''}${studyInstanceUID !== currentStudyInstanceUID ? ' is-prior-study' : ''}`;
    if (maximizedViewport === null) return base;
    if (maximizedViewport === viewportId) return `${base} maximized`;
    return `${base} hidden`;
  };

  const renderStudyWarning = () => <PriorStudyWarning currentStudyInstanceUID={currentStudyInstanceUID}
    displayedStudyInstanceUID={studyInstanceUID} studyDate={studyDate} studyDescription={studyDescription} />;

  const annotationTools = [
    { name: 'Length', label: '📏 Longitud' },
    { name: 'ArrowAnnotate', label: '➡️ Flecha' },
    { name: 'CircleROI', label: '⭕ Círculo' },
    { name: 'Angle', label: '📐 Ángulo' },
    { name: 'Bidirectional', label: '↔️ Bidireccional' },
    { name: 'RectangleROI', label: '⬜ Rectángulo' },
    { name: 'SplineROI', label: 'Polígono' },
    { name: 'PlanarFreehandROI', label: 'Mano alzada' },
  ] as const;

  const preventMiddleAutoscroll = (event: React.MouseEvent) => {
    if (event.button === 1) event.preventDefault();
  };

  const renderViewports = () => (
    <>
      <div className={getViewportClass('axial')} onMouseDownCapture={() => onViewportSelect(AXIAL_VIEWPORT_ID)}>
        {renderStudyWarning()}
        <div className="mpr-viewport-label">Axial</div>
        <div
          ref={axialRef}
          id={AXIAL_VIEWPORT_ID}
          className="mpr-viewport"
          tabIndex={isLoading ? undefined : 0}
          {...imageMenuEvents}
          onDoubleClick={() => handleDoubleClick('axial')}
        />
        {!isLoading && <ViewportDisplayOverlay viewportId={AXIAL_VIEWPORT_ID} showScale={showScale} pixelSpacing={series.instances[0]?.pixelSpacing} />}
      </div>
      <div className={getViewportClass('sagittal')} onMouseDownCapture={() => onViewportSelect(SAGITTAL_VIEWPORT_ID)}>
        {renderStudyWarning()}
        <div className="mpr-viewport-label">Sagital</div>
        <div
          ref={sagittalRef}
          id={SAGITTAL_VIEWPORT_ID}
          className="mpr-viewport"
          tabIndex={isLoading ? undefined : 0}
          {...imageMenuEvents}
          onDoubleClick={() => handleDoubleClick('sagittal')}
        />
        {!isLoading && <ViewportDisplayOverlay viewportId={SAGITTAL_VIEWPORT_ID} showScale={showScale} pixelSpacing={series.instances[0]?.pixelSpacing} />}
      </div>
      <div className={getViewportClass('coronal')} onMouseDownCapture={() => onViewportSelect(CORONAL_VIEWPORT_ID)}>
        {renderStudyWarning()}
        <div className="mpr-viewport-label">Coronal</div>
        <div
          ref={coronalRef}
          id={CORONAL_VIEWPORT_ID}
          className="mpr-viewport"
          tabIndex={isLoading ? undefined : 0}
          {...imageMenuEvents}
          onDoubleClick={() => handleDoubleClick('coronal')}
        />
        {!isLoading && <ViewportDisplayOverlay viewportId={CORONAL_VIEWPORT_ID} showScale={showScale} pixelSpacing={series.instances[0]?.pixelSpacing} />}
      </div>
    </>
  );

  const renderAnnotationToolbar = () => (
    <div className="mpr-annotation-toolbar">
      <button
        className={`annotation-tool-btn ${activeTool === 'WindowLevel' ? 'active' : ''}`}
        onClick={() => onToolChange('WindowLevel')}
        title="Window/Level"
      >
        🖱️ W/L
      </button>
      {annotationTools.map(tool => (
        <button
          key={tool.name}
          className={`annotation-tool-btn ${activeTool === tool.name ? 'active' : ''}`}
          onClick={() => onToolChange(tool.name)}
          title={tool.name}
        >
          {tool.label}
        </button>
      ))}
    </div>
  );

  if (embedded) {
    return (
      <div ref={containerRef} className="mpr-view-embedded">
        {error && (
          <div className="mpr-error">
            <span>⚠ {error}</span>
          </div>
        )}

        {isLoading && (
          <div className="mpr-loading">
            <div className="loading-spinner"></div>
            <p>Cargando volumen para MPR...</p>
          </div>
        )}

        {renderAnnotationToolbar()}

        <div className={`mpr-grid ${maximizedViewport ? 'single-viewport' : ''}`} onMouseDownCapture={preventMiddleAutoscroll}>
          {renderViewports()}
        </div>

        <div className="mpr-tools-info">
          <span>🖱 Izq: {activeTool === 'WindowLevel' ? 'Window/Level' : 'Anotación'}</span>
          <span>🖱 Der: {mouseToolBindings.secondary}</span>
          <span>🖱 Medio: {mouseToolBindings.auxiliary}</span>
          <span>🔄 Rueda: Scroll</span>
          <span>🖱 Ctrl+Izq: Crosshair</span>
          <span>🖱 Doble click: Maximizar/Restaurar</span>
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="mpr-view">
      <div className="mpr-header">
        <button className="mpr-back-btn" onClick={onBack}>
          ← Volver al visor
        </button>
        <h3>MPR - {series.seriesDescription || `Serie ${series.seriesNumber}`}</h3>
        <span className="mpr-info">{series.instances.length} imágenes</span>
      </div>

      {error && (
        <div className="mpr-error">
          <span>⚠ {error}</span>
        </div>
      )}

      {isLoading && (
        <div className="mpr-loading">
          <div className="loading-spinner"></div>
          <p>Cargando volumen para MPR...</p>
        </div>
      )}

      {renderAnnotationToolbar()}

      <div className={`mpr-grid ${maximizedViewport ? 'single-viewport' : ''}`} onMouseDownCapture={preventMiddleAutoscroll}>
        {renderViewports()}
      </div>

      <div className="mpr-tools-info">
        <span>🖱 Izq: {activeTool === 'WindowLevel' ? 'Window/Level' : 'Anotación'}</span>
        <span>🖱 Der: {mouseToolBindings.secondary}</span>
        <span>🖱 Medio: {mouseToolBindings.auxiliary}</span>
        <span>🔄 Rueda: Scroll</span>
        <span>🖱 Ctrl+Izq: Crosshair</span>
        <span>🖱 Doble click: Maximizar/Restaurar</span>
      </div>
    </div>
  );
};

export default MPRView;
