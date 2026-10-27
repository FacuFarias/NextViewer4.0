import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DicomSeries, DicomStudy } from '../types/dicom';
import type { GridLayout, HangingAssignment, HangingProtocol } from '../types/hangingProtocol';
import type { ClinicalMouseTool } from '../types/tools';
import { dicomWebService } from '../services/dicomWeb';
import { getConfig } from '../services/config';
import { selectPriorStudies } from '../services/priorStudies';
import { getViewportStudyNotes } from '../services/studyNotes';
import { isClinicalImageModality, isSeriesMprCapable, resolveViewerModality } from '../services/viewerModality';
import {
  assignSeries, layoutSlotCount, listPersonalProtocols, resolvePrimaryModality, selectHangingProtocol,
} from '../services/hangingProtocols';
import { hasPersonalizationAccess } from '../services/tokenHandoff';
import { useDicomViewer } from '../hooks/useDicomViewer';
import DicomOverlay from './DicomOverlay';
import PriorStudyWarning from './PriorStudyWarning';
import ViewportLinkControls from './ViewportLinkControls';
import DicomTagsModal from './DicomTagsModal';
import type { DicomTagsTarget } from '../types/dicomTags';
import DownloadButton from './DownloadButton';
import HangingProtocolsPanel from './HangingProtocolsPanel';
import { IconMPR } from './Icons';
import MPRView from './MPRView';
import MeasurementsPanel from './MeasurementsPanel';
import ResizeHandle from './ResizeHandle';
import SeriesPanel, { PatientInfo, SERIES_DRAG_MIME } from './SeriesPanel';
import Toolbar, { AnnotationToolbar } from './Toolbar';

const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 500;
const MOBILE_VIEWER_QUERY = '(max-width: 900px)';

interface DicomViewerProps { studyInstanceUID: string; shareAccess: boolean; clinicalAccess: boolean }

interface LayoutSnapshot {
  layout: HangingProtocol['layout'];
  assignments: HangingAssignment[];
  activeProtocol: HangingProtocol | null;
  columnRatios: number[];
  rowRatios: number[];
}

interface LayoutDimensions {
  rows: number;
  columns: number;
}

interface ViewportGridPosition {
  row: number;
  column: number;
}

type DividerAxis = 'column' | 'row';

function getLayoutDimensions(layout: string): LayoutDimensions {
  if (layout === 'mpr') return { rows: 1, columns: 1 };
  const [rows, columns] = layout.split('x').map(Number);
  return {
    rows: Number.isFinite(rows) && rows > 0 ? rows : 1,
    columns: Number.isFinite(columns) && columns > 0 ? columns : 1,
  };
}

function normalizeRatios(ratios: number[], count: number): number[] {
  if (count <= 0) return [1];
  return Array.from({ length: count }, (_, index) => {
    const ratio = ratios[index];
    return Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  });
}

function buildTrackTemplate(ratios: number[]): string {
  return ratios.flatMap((ratio, index) => [
    `minmax(0, ${ratio}fr)`,
    ...(index < ratios.length - 1 ? ['10px'] : []),
  ]).join(' ');
}

export default function DicomViewer({ studyInstanceUID, shareAccess, clinicalAccess }: DicomViewerProps) {
  const {
    state, instanceStudyNotes, instanceProgress, registerViewportElement, applyProtocolLayout, loadSeries, selectViewport,
    setWindowLevel, resetView, invertColors, mouseToolBindings, setMouseToolBinding,
    shiftMouseToolBindings, setShiftMouseToolBinding,
    setImageIndex, undoLastAnnotation, referenceLinesEnabled, setReferenceLinesEnabled,
    measurements, selectMeasurement, removeMeasurement, presentationStates,
    activePresentationStateUID, applyPresentationState, savePresentationState, deletePresentationState,
    viewportLinks, toggleViewportLink,
  } = useDicomViewer(studyInstanceUID);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [priorStudies, setPriorStudies] = useState<DicomStudy[]>([]);
  const [isLoadingPriors, setIsLoadingPriors] = useState(false);
  const [priorStudiesError, setPriorStudiesError] = useState<string | null>(null);
  const [leftSidebarWidth, setLeftSidebarWidth] = useState(280);
  const [rightSidebarWidth, setRightSidebarWidth] = useState(240);
  const [isToolsSidebarOpen, setIsToolsSidebarOpen] = useState(false);
  const [isMobileToolsOpen, setIsMobileToolsOpen] = useState(false);
  const [isHangingPanelOpen, setIsHangingPanelOpen] = useState(false);
  const [personalProtocols, setPersonalProtocols] = useState<HangingProtocol[]>([]);
  const [protocolsReady, setProtocolsReady] = useState(false);
  const [activeProtocol, setActiveProtocol] = useState<HangingProtocol | null>(null);
  const [layoutHistory, setLayoutHistory] = useState<LayoutSnapshot[]>([]);
  const [dragOverViewportId, setDragOverViewportId] = useState<string | null>(null);
  const [showOverlays, setShowOverlays] = useState(true);
  const [dicomTagsTarget, setDicomTagsTarget] = useState<DicomTagsTarget | null>(null);
  const closeDicomTags = useCallback(() => setDicomTagsTarget(null), []);
  useEffect(() => setDicomTagsTarget(null), [studyInstanceUID]);
  const [viewportColumnRatios, setViewportColumnRatios] = useState<number[]>([1]);
  const [viewportRowRatios, setViewportRowRatios] = useState<number[]>([1]);
  const [isMobileViewport, setIsMobileViewport] = useState(() => window.matchMedia(MOBILE_VIEWER_QUERY).matches);
  const appliedStudyRef = useRef('');
  const viewportRatioStudyRef = useRef<string | undefined>(undefined);
  const horizontalViewportGridRef = useRef<HTMLDivElement | null>(null);
  const config = getConfig();
  const canInspectDicomTags = clinicalAccess && !shareAccess;
  const canEditProtocols = !shareAccess && hasPersonalizationAccess();
  const activeViewport = useMemo(
    () => state.viewports.find(viewport => viewport.id === state.activeViewportId) || state.viewports[0],
    [state.activeViewportId, state.viewports]
  );
  const activeSeries = activeViewport?.series || null;
  const availableStudies = useMemo(
    () => state.currentStudy ? [state.currentStudy, ...priorStudies] : [],
    [priorStudies, state.currentStudy]
  );
  const activeStudy = useMemo(() => {
    const activeStudyUID = activeSeries?.studyInstanceUID || state.currentStudy?.studyInstanceUID;
    return availableStudies.find(study => study.studyInstanceUID === activeStudyUID) || state.currentStudy;
  }, [activeSeries?.studyInstanceUID, availableStudies, state.currentStudy]);
  const mprCapable = Boolean(config.mprEnabled && activeSeries && isSeriesMprCapable(activeSeries));
  const mprActive = state.layoutMode === 'mpr';
  const mprAvailable = Boolean(mprActive && mprCapable);
  const showMprToggle = Boolean(config.mprEnabled && activeSeries && (mprCapable || mprActive));
  const referenceLineViewports = useMemo(
    () => state.viewports.filter(viewport => viewport.isLoaded && viewport.instance),
    [state.viewports]
  );
  const referenceLinesAvailable = Boolean(
    !mprActive && resolveViewerModality(activeSeries?.modality, state.currentStudy?.modality) === 'mr' &&
    referenceLineViewports.length > 1
  );
  const { rows: layoutRows, columns: layoutColumns } = getLayoutDimensions(state.layoutMode);
  const isResizableLayout = !isMobileViewport && (layoutRows > 1 || layoutColumns > 1);
  const activeColumnRatios = normalizeRatios(viewportColumnRatios, layoutColumns);
  const activeRowRatios = normalizeRatios(viewportRowRatios, layoutRows);

  const resetViewportRatios = useCallback((layout: string) => {
    const { rows, columns } = getLayoutDimensions(layout);
    setViewportColumnRatios(Array.from({ length: columns }, () => 1));
    setViewportRowRatios(Array.from({ length: rows }, () => 1));
  }, []);

  const preferredReferenceViewportId = useMemo(() => {
    const axialViewport = referenceLineViewports.find(viewport => {
      const orientation = viewport.instance?.imageOrientationPatient;
      if (!orientation || orientation.length !== 6) return false;
      const normal = [
        orientation[1] * orientation[5] - orientation[2] * orientation[4],
        orientation[2] * orientation[3] - orientation[0] * orientation[5],
        orientation[0] * orientation[4] - orientation[1] * orientation[3],
      ];
      return Math.abs(normal[2]) > 0.75;
    });
    return axialViewport?.id || activeViewport?.id;
  }, [activeViewport?.id, referenceLineViewports]);

  useEffect(() => {
    const { rows, columns } = getLayoutDimensions(state.layoutMode);
    const studyUID = state.currentStudy?.studyInstanceUID;
    const isNewStudy = viewportRatioStudyRef.current !== studyUID;
    viewportRatioStudyRef.current = studyUID;
    if (isNewStudy) {
      setViewportColumnRatios(Array.from({ length: columns }, () => 1));
      setViewportRowRatios(Array.from({ length: rows }, () => 1));
      return;
    }
    setViewportColumnRatios(previous => normalizeRatios(previous, columns));
    setViewportRowRatios(previous => normalizeRatios(previous, rows));
  }, [state.currentStudy?.studyInstanceUID, state.layoutMode]);

  const handleDividerPointerDown = useCallback((axis: DividerAxis, dividerIndex: number, event: React.PointerEvent<HTMLDivElement>) => {
    if (!isResizableLayout) return;
    const grid = horizontalViewportGridRef.current;
    if (!grid) return;

    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const isColumnDivider = axis === 'column';
    const initialRatios = [...(isColumnDivider ? activeColumnRatios : activeRowRatios)];
    if (initialRatios.length < 2 || dividerIndex >= initialRatios.length - 1) return;
    const totalWeight = initialRatios.reduce((sum, ratio) => sum + ratio, 0) || 1;
    const availableSize = Math.max(1, (isColumnDivider ? grid.clientWidth : grid.clientHeight) - 6 - (initialRatios.length - 1) * 10);
    const minimumWeight = Math.min(
      totalWeight / initialRatios.length * 0.7,
      (150 / availableSize) * totalWeight,
    );
    const pairWeight = initialRatios[dividerIndex] + initialRatios[dividerIndex + 1];
    const startPosition = isColumnDivider ? event.clientX : event.clientY;

    const clamp = (value: number, minimum: number, maximum: number) => Math.min(maximum, Math.max(minimum, value));
    const handlePointerMove = (moveEvent: PointerEvent) => {
      const currentPosition = isColumnDivider ? moveEvent.clientX : moveEvent.clientY;
      const deltaWeight = ((currentPosition - startPosition) / availableSize) * totalWeight;
      const firstWeight = clamp(initialRatios[dividerIndex] + deltaWeight, minimumWeight, pairWeight - minimumWeight);
      const nextRatios = [...initialRatios];
      nextRatios[dividerIndex] = firstWeight;
      nextRatios[dividerIndex + 1] = pairWeight - firstWeight;
      if (isColumnDivider) setViewportColumnRatios(nextRatios);
      else setViewportRowRatios(nextRatios);
    };
    const handlePointerUp = () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.dispatchEvent(new Event('resize'));
    };

    document.body.style.cursor = isColumnDivider ? 'col-resize' : 'row-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
  }, [activeColumnRatios, activeRowRatios, isResizableLayout]);

  const handleDividerKeyDown = useCallback((axis: DividerAxis, dividerIndex: number, event: React.KeyboardEvent<HTMLDivElement>) => {
    const isColumnDivider = axis === 'column';
    const ratios = isColumnDivider ? activeColumnRatios : activeRowRatios;
    const direction = isColumnDivider
      ? (event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0)
      : (event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0);
    if (!direction || dividerIndex >= ratios.length - 1) return;

    event.preventDefault();
    const pairWeight = ratios[dividerIndex] + ratios[dividerIndex + 1];
    const minimumWeight = Math.min(pairWeight / 2 * 0.7, 0.1 * pairWeight);
    const firstWeight = Math.min(pairWeight - minimumWeight, Math.max(minimumWeight, ratios[dividerIndex] + direction * pairWeight * 0.05));
    const nextRatios = [...ratios];
    nextRatios[dividerIndex] = firstWeight;
    nextRatios[dividerIndex + 1] = pairWeight - firstWeight;
    if (isColumnDivider) setViewportColumnRatios(nextRatios);
    else setViewportRowRatios(nextRatios);
  }, [activeColumnRatios, activeRowRatios]);

  const recordLayoutSnapshot = useCallback(() => {
    if (!state.viewports.length) return;
    setLayoutHistory(previous => [...previous, {
      layout: state.layoutMode,
      assignments: state.viewports.map(viewport => ({
        slot: viewport.slot,
        label: viewport.label,
        series: viewport.series || undefined,
      })),
      activeProtocol,
      columnRatios: [...viewportColumnRatios],
      rowRatios: [...viewportRowRatios],
    }]);
  }, [activeProtocol, state.layoutMode, state.viewports, viewportColumnRatios, viewportRowRatios]);

  useEffect(() => {
    let cancelled = false;
    setProtocolsReady(false);
    if (!canEditProtocols) {
      setPersonalProtocols([]);
      setProtocolsReady(true);
      return () => { cancelled = true; };
    }
    void listPersonalProtocols()
      .then(protocols => { if (!cancelled) setPersonalProtocols(protocols); })
      .catch(error => {
        console.warn('No se pudieron cargar los hanging protocols personales.', error);
        if (!cancelled) setPersonalProtocols([]);
      })
      .finally(() => { if (!cancelled) setProtocolsReady(true); });
    return () => { cancelled = true; };
  }, [canEditProtocols, studyInstanceUID]);

  useEffect(() => {
    setLayoutHistory([]);
  }, [studyInstanceUID]);

  useEffect(() => {
    let cancelled = false;
    const currentStudy = state.currentStudy;
    setPriorStudies([]);
    setPriorStudiesError(null);

    if (!currentStudy || shareAccess || !currentStudy.patientID) {
      setIsLoadingPriors(false);
      return () => { cancelled = true; };
    }

    setIsLoadingPriors(true);
    void dicomWebService.searchStudies({ PatientID: currentStudy.patientID, limit: '100' })
      .then(candidates => Promise.allSettled(
        selectPriorStudies(currentStudy, candidates).map(async priorStudy => {
          const allSeries = await dicomWebService.getStudySeries(priorStudy.studyInstanceUID);
          const series = allSeries.filter(entry => isClinicalImageModality(entry.modality));
          return { ...priorStudy, series };
        })
      ))
      .then(results => {
        if (cancelled) return;
        const studies = results
          .filter((result): result is PromiseFulfilledResult<DicomStudy> => result.status === 'fulfilled')
          .map(result => result.value)
          .filter(priorStudy => priorStudy.series.length > 0);
        setPriorStudies(studies);
        if (results.some(result => result.status === 'rejected')) {
          setPriorStudiesError('Algunos estudios previos no pudieron cargarse.');
        }
      })
      .catch(error => {
        console.warn('No se pudieron consultar los estudios previos del paciente.', error);
        if (!cancelled) setPriorStudiesError('No se pudieron consultar los estudios previos.');
      })
      .finally(() => { if (!cancelled) setIsLoadingPriors(false); });

    return () => { cancelled = true; };
  }, [shareAccess, state.currentStudy]);

  useEffect(() => {
    const mediaQuery = window.matchMedia(MOBILE_VIEWER_QUERY);
    const updateMobileViewport = () => setIsMobileViewport(mediaQuery.matches);
    updateMobileViewport();
    mediaQuery.addEventListener('change', updateMobileViewport);
    return () => mediaQuery.removeEventListener('change', updateMobileViewport);
  }, []);

  useEffect(() => {
    if (!isToolsSidebarOpen && !isMobileToolsOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsToolsSidebarOpen(false);
        setIsMobileToolsOpen(false);
      }
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [isMobileToolsOpen, isToolsSidebarOpen]);

  const applyProtocol = useCallback((protocol: HangingProtocol, allowMpr = false) => {
    if (!state.currentStudy) return;
    // MPR is an explicit viewer action. An old active personal protocol may
    // still contain layout=mpr, so never let automatic study initialization
    // open that layout.
    const effectiveProtocol = !allowMpr && protocol.layout === 'mpr'
      ? { ...protocol, layout: '1x1' as const }
      : protocol;
    setActiveProtocol(effectiveProtocol);
    applyProtocolLayout(effectiveProtocol.layout, assignSeries(effectiveProtocol, state.currentStudy.series));
  }, [applyProtocolLayout, state.currentStudy]);

  useEffect(() => {
    if (!state.currentStudy || !protocolsReady) return;
    const signature = `${state.currentStudy.studyInstanceUID}:${personalProtocols
      .filter(protocol => protocol.isActive).map(protocol => protocol.id).sort().join(',')}`;
    if (appliedStudyRef.current === signature) return;
    appliedStudyRef.current = signature;
    applyProtocol(selectHangingProtocol(state.currentStudy, personalProtocols));
  }, [applyProtocol, personalProtocols, protocolsReady, state.currentStudy]);

  useEffect(() => {
    const objectUrls: string[] = [];
    let cancelled = false;
    const loadThumbnails = async (studies: DicomStudy[]) => {
      const entries = await Promise.all(studies.flatMap(study => study.series.map(async series => {
        const url = await dicomWebService.getSeriesThumbnailUrl(
          series.studyInstanceUID || study.studyInstanceUID,
          series.seriesInstanceUID
        );
        if (url) objectUrls.push(url);
        return [series.seriesInstanceUID, url] as const;
      })));
      if (!cancelled) setThumbnails(Object.fromEntries(entries.filter(([, url]) => Boolean(url))) as Record<string, string>);
    };
    if (availableStudies.length) void loadThumbnails(availableStudies);
    return () => { cancelled = true; objectUrls.forEach(url => URL.revokeObjectURL(url)); };
  }, [availableStudies]);

  const handleSeriesSelect = useCallback((series: DicomSeries) => {
    if (!state.currentStudy) return;
    void loadSeries(series.studyInstanceUID || state.currentStudy.studyInstanceUID, series, state.activeViewportId);
  }, [loadSeries, state.activeViewportId, state.currentStudy]);
  const changeActiveSeries = useCallback((direction: 1 | -1) => {
    if (!activeStudy || !activeSeries) return;
    const currentIndex = activeStudy.series.findIndex(series => series.seriesInstanceUID === activeSeries.seriesInstanceUID);
    if (currentIndex < 0) return;
    const nextIndex = currentIndex + direction;
    if (nextIndex < 0 || nextIndex >= activeStudy.series.length) return;
    const nextSeries = activeStudy.series[nextIndex];
    void loadSeries(activeStudy.studyInstanceUID, nextSeries, state.activeViewportId);
  }, [activeSeries, activeStudy, loadSeries, state.activeViewportId]);
  const handleViewportDragOver = useCallback((event: React.DragEvent<HTMLElement>, viewportId: string) => {
    if (!Array.from(event.dataTransfer.types).includes(SERIES_DRAG_MIME)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDragOverViewportId(viewportId);
  }, []);
  const handleViewportDrop = useCallback((event: React.DragEvent<HTMLElement>, viewportId: string) => {
    event.preventDefault();
    setDragOverViewportId(null);
    try {
      const payload = JSON.parse(event.dataTransfer.getData(SERIES_DRAG_MIME)) as {
        studyInstanceUID?: string;
        seriesInstanceUID?: string;
      };
      if (!payload.studyInstanceUID || !payload.seriesInstanceUID) return;
      const study = availableStudies.find(item => item.studyInstanceUID === payload.studyInstanceUID);
      const series = study?.series.find(item => item.seriesInstanceUID === payload.seriesInstanceUID);
      if (study && series) void loadSeries(study.studyInstanceUID, series, viewportId);
    } catch {
      // Ignore drops that do not come from a NextViewer series card.
    }
  }, [availableStudies, loadSeries]);
  const handleViewportDragLeave = useCallback((event: React.DragEvent<HTMLElement>, viewportId: string) => {
    const relatedTarget = event.relatedTarget;
    if (relatedTarget instanceof Node && event.currentTarget.contains(relatedTarget)) return;
    setDragOverViewportId(previous => previous === viewportId ? null : previous);
  }, []);
  const toggleMpr = useCallback(() => {
    if (!activeSeries || !config.mprEnabled || (!mprActive && !mprCapable)) return;
    recordLayoutSnapshot();
    const nextLayout = mprActive ? '1x1' : 'mpr';
    resetViewportRatios(nextLayout);
    applyProtocolLayout(nextLayout, [{
      slot: 0,
      label: 'Serie principal',
      series: activeSeries,
    }]);
  }, [activeSeries, applyProtocolLayout, config.mprEnabled, mprActive, mprCapable, recordLayoutSnapshot, resetViewportRatios]);
  const handleToolChange = useCallback((toolName: ClinicalMouseTool) => {
    setMouseToolBinding('primary', toolName);
  }, [setMouseToolBinding]);
  const handleReferenceLinesToggle = useCallback(() => {
    if (!referenceLinesAvailable) return;
    setReferenceLinesEnabled(!referenceLinesEnabled, preferredReferenceViewportId);
  }, [preferredReferenceViewportId, referenceLinesAvailable, referenceLinesEnabled, setReferenceLinesEnabled]);
  const handlePresentationStateSave = useCallback(async () => {
    if (shareAccess) return;
    try {
      await savePresentationState();
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'No se pudo guardar el PR.');
    }
  }, [savePresentationState, shareAccess]);
  const resizeLeft = useCallback((delta: number) => setLeftSidebarWidth(previous => Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, previous + delta))), []);
  const resizeRight = useCallback((delta: number) => setRightSidebarWidth(previous => Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, previous + delta))), []);
  const finishResize = useCallback(() => window.dispatchEvent(new Event('resize')), []);

  const handleProtocolApply = useCallback((protocol: HangingProtocol) => {
    if (!state.currentStudy || protocol.modality !== resolvePrimaryModality(state.currentStudy)) return;
    recordLayoutSnapshot();
    resetViewportRatios(protocol.layout);
    applyProtocol(protocol, true);
  }, [applyProtocol, recordLayoutSnapshot, resetViewportRatios, state.currentStudy]);

  const handleLayoutChange = useCallback((layout: GridLayout) => {
    if (!state.currentStudy || state.layoutMode === layout) return;

    const visibleSeries = state.viewports
      .map(viewport => viewport.series)
      .filter((series): series is DicomSeries => Boolean(series));
    const visibleSeriesIds = new Set(visibleSeries.map(series => series.seriesInstanceUID));
    const remainingSeries = state.currentStudy.series.filter(
      series => !visibleSeriesIds.has(series.seriesInstanceUID)
    );
    const seriesForLayout = [...visibleSeries, ...remainingSeries].slice(0, layoutSlotCount(layout));
    const assignments = Array.from({ length: layoutSlotCount(layout) }, (_, slot) => ({
      slot,
      label: `Viewport ${slot + 1}`,
      series: seriesForLayout[slot],
    }));

    recordLayoutSnapshot();
    setActiveProtocol(null);
    resetViewportRatios(layout);
    applyProtocolLayout(layout, assignments);
  }, [applyProtocolLayout, recordLayoutSnapshot, resetViewportRatios, state.currentStudy, state.layoutMode, state.viewports]);

  const handleUndoLayout = useCallback(() => {
    if (!state.currentStudy || !layoutHistory.length) return;
    const snapshot = layoutHistory[layoutHistory.length - 1];
    setLayoutHistory(previous => previous.slice(0, -1));
    setActiveProtocol(snapshot.activeProtocol);
    setViewportColumnRatios(snapshot.columnRatios);
    setViewportRowRatios(snapshot.rowRatios);
    applyProtocolLayout(snapshot.layout, snapshot.assignments);
  }, [applyProtocolLayout, layoutHistory, state.currentStudy]);

  const handleUndo = useCallback(() => {
    if (!undoLastAnnotation()) handleUndoLayout();
  }, [handleUndoLayout, undoLastAnnotation]);

  useEffect(() => {
    const undoOnShortcut = (event: KeyboardEvent) => {
      const target = event.target;
      const isEditing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
      if (isEditing || event.shiftKey || (!event.ctrlKey && !event.metaKey) || event.key.toLowerCase() !== 'z') return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      handleUndo();
    };
    window.addEventListener('keydown', undoOnShortcut, true);
    return () => window.removeEventListener('keydown', undoOnShortcut, true);
  }, [handleUndo]);

  useEffect(() => {
    const handleViewerShortcut = (event: KeyboardEvent) => {
      const target = event.target;
      const isEditing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
      if (isEditing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

      const key = event.key.toLowerCase();
      if (key === 'n') {
        event.preventDefault();
        changeActiveSeries(1);
      } else if (key === 'e') {
        event.preventDefault();
        changeActiveSeries(-1);
      } else if (key === 'o') {
        event.preventDefault();
        setShowOverlays(previous => !previous);
      }
    };

    window.addEventListener('keydown', handleViewerShortcut);
    return () => window.removeEventListener('keydown', handleViewerShortcut);
  }, [changeActiveSeries]);

  useEffect(() => {
    const handlePresentationStateShortcut = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('dialog[open]')) return;
      const isEditing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement || (target instanceof HTMLElement && target.isContentEditable);
      const isSaveShortcut = event.code === 'KeyS' || event.key.toLowerCase() === 's';
      if (isEditing || event.altKey || event.shiftKey || (!event.ctrlKey && !event.metaKey) || !isSaveShortcut) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      void handlePresentationStateSave();
    };
    document.addEventListener('keydown', handlePresentationStateShortcut, true);
    return () => document.removeEventListener('keydown', handlePresentationStateShortcut, true);
  }, [handlePresentationStateSave]);

  const renderStackViewport = (viewport: typeof activeViewport, gridPosition?: ViewportGridPosition) => {
    if (!viewport) return null;
    const modality = resolveViewerModality(viewport.series?.modality, state.currentStudy?.modality, viewport.instance?.modality);
    const viewportStudyUID = viewport.series?.studyInstanceUID || state.currentStudy?.studyInstanceUID;
    const isPriorStudy = Boolean(viewport.series && viewportStudyUID && viewportStudyUID !== studyInstanceUID);
    const viewportStudy = availableStudies.find(study => study.studyInstanceUID === viewportStudyUID);
    const scrollLink = viewportLinks.find(link => link.leftId === viewport.id || link.rightId === viewport.id);
    const partner = scrollLink && state.viewports.find(item => item.id === (scrollLink.leftId === viewport.id ? scrollLink.rightId : scrollLink.leftId));
    const studyNotes = getViewportStudyNotes(
      viewportStudy, instanceStudyNotes, viewport.slot, mprActive,
      clinicalAccess && state.currentStudy?.studyInstanceUID === studyInstanceUID, shareAccess,
      viewport.instance?.additionalPatientHistory,
    );
    return (
      <section
        key={viewport.id}
        className={`clinical-stack-panel viewer-modality-${modality} ${isPriorStudy ? 'is-prior-study' : ''} ${state.activeViewportId === viewport.id ? 'active' : ''} ${dragOverViewportId === viewport.id ? 'drag-over' : ''}`}
        style={gridPosition ? {
          gridColumn: gridPosition.column * 2 + 1,
          gridRow: gridPosition.row * 2 + 1,
        } : undefined}
        onMouseDownCapture={event => {
          const bindings = event.shiftKey ? shiftMouseToolBindings : mouseToolBindings;
          const button = event.button === 0 ? 'primary' : event.button === 1 ? 'auxiliary' : 'secondary';
          if (state.activeViewportId !== viewport.id && bindings[button] === 'Length') {
            // Select before Cornerstone receives the event and starts a measurement.
            event.preventDefault();
            event.stopPropagation();
            selectViewport(viewport.id);
          }
        }}
        onMouseDown={() => selectViewport(viewport.id)}
        onContextMenu={event => event.preventDefault()}
        onDragOver={event => handleViewportDragOver(event, viewport.id)}
        onDragLeave={event => handleViewportDragLeave(event, viewport.id)}
        onDrop={event => handleViewportDrop(event, viewport.id)}
      >
        <div className="viewport-area">
          <div className="viewport-container">
            <PriorStudyWarning currentStudyInstanceUID={studyInstanceUID}
              displayedStudyInstanceUID={viewport.series ? viewportStudyUID : undefined}
              studyDate={viewportStudy?.studyDate} studyDescription={viewportStudy?.studyDescription} />
            <div
              ref={element => registerViewportElement(viewport.id, element)}
              id={viewport.id}
              className="dicom-viewport"
              onContextMenu={event => {
                event.preventDefault();
                event.stopPropagation();
              }}
            >
              {!viewport.series && !state.isLoading && <div className="placeholder"><p>Sin serie coincidente</p></div>}
            </div>
            {dragOverViewportId === viewport.id && <div className="viewport-drop-hint">Soltar serie aquí</div>}
            {viewport.label && <span className="clinical-viewport-label">{viewport.label}</span>}
            {partner && <span className="viewport-link-badge">Link ↔ V{partner.slot + 1}{scrollLink?.automatic ? ' · AUTO' : ''}</span>}
            {showOverlays && viewport.isLoaded && viewportStudy && (
              <DicomOverlay study={viewportStudy} instance={viewport.instance} series={viewport.series} imageIndex={viewport.imageIndex} totalImages={viewport.series?.instances.length || 0} windowLevel={viewport.windowLevel} studyNotes={studyNotes} />
            )}
          </div>
          {viewport.isLoaded && (viewport.series?.instances.length || 0) > 1 && (
            <div className="mobile-instance-navigator" aria-label="Navegación vertical de instancias">
              <span className="mobile-instance-counter">{viewport.imageIndex + 1}/{viewport.series?.instances.length}</span>
              <input
                type="range"
                min="0"
                max={(viewport.series?.instances.length || 1) - 1}
                value={viewport.imageIndex}
                onChange={event => setImageIndex(Number(event.currentTarget.value), viewport.id)}
                aria-label="Instancia activa"
                aria-orientation="vertical"
                aria-valuetext={`Instancia ${viewport.imageIndex + 1} de ${viewport.series?.instances.length}`}
              />
            </div>
          )}
        </div>
        {viewport.isLoaded && viewport.instance && (
          <div className="image-info-bar">
            <span>Im: {viewport.imageIndex + 1}/{viewport.series?.instances.length}</span><span>|</span>
            <span>{viewport.instance.rows}×{viewport.instance.columns}</span><span>|</span><span>{viewport.instance.bitsAllocated} bits</span>
            {(viewport.instance.numberOfFrames || 1) > 1 && <><span>|</span><span>Frame {viewport.instance.frameNumber}/{viewport.instance.numberOfFrames}</span></>}
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="dicom-viewer viewer-mode">
      <header
        className={`viewer-header compact ${state.layoutMode === '1x2' ? 'layout-1x2' : ''}`}
        style={{ '--viewer-sidebar-width': `${leftSidebarWidth}px` } as React.CSSProperties}
      >
        <div className="header-left"><span className="viewer-brand">NextViewer</span></div>
        {state.isLoaded && <div className="header-center">
          <AnnotationToolbar
            activeTool={mouseToolBindings.primary}
            onToolChange={handleToolChange}
            mouseToolBindings={mouseToolBindings}
            onMouseToolChange={setMouseToolBinding}
            shiftMouseToolBindings={shiftMouseToolBindings}
            onShiftMouseToolChange={setShiftMouseToolBinding}
            onUndo={handleUndo}
            onReferenceLinesToggle={referenceLinesAvailable ? handleReferenceLinesToggle : undefined}
            referenceLinesEnabled={referenceLinesEnabled}
            viewportLinkControls={<ViewportLinkControls viewports={state.viewports} activeViewportId={state.activeViewportId} links={viewportLinks} onToggleLink={toggleViewportLink} />}
            onResetView={resetView}
            onInvertColors={invertColors}
            layout={state.layoutMode}
            onLayoutChange={handleLayoutChange}
            toolsSidebarOpen={isToolsSidebarOpen}
            onToolsToggle={() => setIsToolsSidebarOpen(previous => !previous)}
          />
        </div>}
        <div className="header-right">
          {state.isLoaded && showMprToggle && <button
            type="button"
            className={`mpr-toggle-btn ${mprActive ? 'active' : ''}`}
            onClick={toggleMpr}
            aria-pressed={mprActive}
            title={mprActive ? 'Cerrar reconstrucciones MPR' : 'Activar reconstrucciones MPR'}
          >
            <IconMPR className="mpr-toggle-icon" />
            <span className="desktop-only">{mprActive ? 'Cerrar MPR' : 'Activar MPR'}</span>
            <span className="mobile-only" aria-hidden="true">MPR</span>
          </button>}
          {state.currentStudy && <span
            className="patient-badge"
            role={isMobileViewport ? 'button' : undefined}
            tabIndex={isMobileViewport ? 0 : undefined}
            aria-controls={isMobileViewport ? 'clinical-tools-sidebar' : undefined}
            aria-expanded={isMobileViewport ? isToolsSidebarOpen : undefined}
            onClick={() => {
              if (isMobileViewport) setIsToolsSidebarOpen(previous => !previous);
            }}
            onKeyDown={event => {
              if (isMobileViewport && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                setIsToolsSidebarOpen(previous => !previous);
              }
            }}
          >{state.currentStudy.patientName || state.currentStudy.patientID}</span>}
        </div>
      </header>

      <div className="viewer-content">
        <aside className="series-sidebar" style={{ width: leftSidebarWidth }}>
          {state.currentStudy && <SeriesPanel
            study={state.currentStudy}
            priorStudies={priorStudies}
            currentSeries={activeViewport?.series || null}
            onSeriesSelect={handleSeriesSelect}
            onSeriesDragEnd={() => setDragOverViewportId(null)}
            thumbnails={thumbnails}
            instanceProgress={instanceProgress}
            isLoadingPriors={isLoadingPriors}
            priorStudiesError={priorStudiesError}
          />}
        </aside>
        <ResizeHandle direction="right" onResize={resizeLeft} onResizeEnd={finishResize} />
        <main className="main-viewport">
          {state.error && <div className="error-message" role="alert"><span className="error-icon">⚠</span><span>{state.error}</span></div>}
          {state.isLoading && <div className="loading-overlay"><div className="loading-spinner" /><p>Cargando imágenes clínicas…</p></div>}
          {state.layoutMode === 'mpr' && activeViewport ? (
            <div className={`clinical-viewport-grid layout-mpr ${mprAvailable ? 'mpr-composite-layout' : ''}`}>
              {renderStackViewport(activeViewport)}
              {!isMobileViewport && config.mprEnabled && mprAvailable && state.currentStudy && activeViewport.series && (
                <section className="mpr-reconstruction-panel">
                  <div className="mpr-reconstruction-header"><span className="mpr-reconstruction-badge">Reconstrucciones MPR</span><span>CT/MR con geometría válida</span></div>
                  <MPRView studyInstanceUID={activeViewport.series.studyInstanceUID || state.currentStudy.studyInstanceUID}
                    currentStudyInstanceUID={studyInstanceUID} studyDate={activeStudy?.studyDate}
                    studyDescription={activeStudy?.studyDescription}
                    series={activeViewport.series} onBack={() => undefined} embedded />
                </section>
              )}
            </div>
          ) : <div
            ref={horizontalViewportGridRef}
            className={`clinical-viewport-grid layout-${state.layoutMode}${isResizableLayout ? ' clinical-resizable' : ''}`}
            style={isResizableLayout ? {
              '--viewport-grid-columns': buildTrackTemplate(activeColumnRatios),
              '--viewport-grid-rows': buildTrackTemplate(activeRowRatios),
            } as React.CSSProperties : undefined}
          >
            {isResizableLayout ? <>
              {state.viewports.map((viewport, index) => renderStackViewport(viewport, {
                row: Math.floor(index / layoutColumns),
                column: index % layoutColumns,
              }))}
              {Array.from({ length: layoutColumns - 1 }, (_, index) => (
                <div
                  key={`column-divider-${index}`}
                  className="viewport-divider viewport-divider-vertical"
                  style={{ gridColumn: index * 2 + 2, gridRow: '1 / -1' }}
                  role="separator"
                  tabIndex={0}
                  aria-orientation="vertical"
                  aria-label={`Redimensionar entre columna ${index + 1} y ${index + 2}`}
                  onPointerDown={event => handleDividerPointerDown('column', index, event)}
                  onKeyDown={event => handleDividerKeyDown('column', index, event)}
                />
              ))}
              {Array.from({ length: layoutRows - 1 }, (_, index) => (
                <div
                  key={`row-divider-${index}`}
                  className="viewport-divider viewport-divider-horizontal"
                  style={{ gridColumn: '1 / -1', gridRow: index * 2 + 2 }}
                  role="separator"
                  tabIndex={0}
                  aria-orientation="horizontal"
                  aria-label={`Redimensionar entre fila ${index + 1} y ${index + 2}`}
                  onPointerDown={event => handleDividerPointerDown('row', index, event)}
                  onKeyDown={event => handleDividerKeyDown('row', index, event)}
                />
              ))}
            </> : state.viewports.map(viewport => renderStackViewport(viewport))}
          </div>}
        </main>
        {isToolsSidebarOpen && <ResizeHandle direction="left" onResize={resizeRight} onResizeEnd={finishResize} />}
          {isToolsSidebarOpen && <button type="button" className="mobile-drawer-backdrop" onClick={() => setIsToolsSidebarOpen(false)} aria-label="Cerrar información y herramientas" />}
          <aside
            id="clinical-tools-sidebar"
            className={`tools-sidebar tools-sidebar-animated ${isToolsSidebarOpen ? 'open' : 'closed'}`}
            style={{ width: isToolsSidebarOpen ? rightSidebarWidth : 0 }}
            aria-hidden={!isToolsSidebarOpen}
            aria-label="Información y herramientas secundarias"
            onTransitionEnd={finishResize}
          >
            <div className="mobile-drawer-header"><strong>Información y herramientas</strong><button type="button" onClick={() => setIsToolsSidebarOpen(false)} aria-label="Cerrar">×</button></div>
            {state.currentStudy && <section className="mobile-secondary-content"><h4>Datos del paciente</h4><PatientInfo study={state.currentStudy} className="mobile-patient-info" includeClinicalDetails /></section>}
            {canInspectDicomTags && <section className="hanging-tools-section">
              <h4>Información DICOM</h4>
              <button type="button" className="hanging-open-btn" disabled={!activeViewport?.isLoaded || !activeViewport.instance || !activeViewport.series}
                onClick={() => {
                  if (!activeViewport?.instance || !activeViewport.series || !activeStudy) return;
                  setDicomTagsTarget({
                    studyInstanceUID: activeViewport.series.studyInstanceUID || activeStudy.studyInstanceUID,
                    seriesInstanceUID: activeViewport.series.seriesInstanceUID,
                    sopInstanceUID: activeViewport.instance.sopInstanceUID,
                    frameNumber: activeViewport.instance.frameNumber,
                    description: `Viewport ${mprActive ? 1 : activeViewport.slot + 1} · Serie ${activeViewport.series.seriesNumber} · Imagen ${activeViewport.imageIndex + 1}${activeViewport.instance.frameNumber ? ` · Fotograma ${activeViewport.instance.frameNumber}` : ''}`,
                  });
                }}>Ver DICOM tags</button>
            </section>}
            {state.isLoaded && <MeasurementsPanel
              measurements={measurements}
              currentImageIndex={activeViewport?.imageIndex ?? -1}
              onMeasurementSelect={selectMeasurement}
              onMeasurementRemove={removeMeasurement}
              presentationStates={presentationStates}
              activeSopInstanceUID={activeViewport?.instance?.sopInstanceUID}
              activeFrameNumber={activeViewport?.instance?.frameNumber}
              activePresentationStateUID={activePresentationStateUID}
              onPresentationStateApply={stateToApply => applyPresentationState(stateToApply)}
              onPresentationStateSave={!shareAccess ? handlePresentationStateSave : undefined}
              onPresentationStateDelete={!shareAccess ? deletePresentationState : undefined}
            />}
            {activeViewport?.instance && <section className="mobile-secondary-content mobile-image-details"><h4>Imagen activa</h4><div className="mobile-technical-info"><div><span>Tamaño:</span><strong>{activeViewport.instance.rows}×{activeViewport.instance.columns}</strong></div><div><span>Bits:</span><strong>{activeViewport.instance.bitsAllocated}</strong></div>{activeViewport.instance.photometricInterpretation && <div><span>Fotometría:</span><strong>{activeViewport.instance.photometricInterpretation}</strong></div>}</div></section>}
            {!shareAccess && <section className="hanging-tools-section"><h4>Presentación</h4><button type="button" className="hanging-open-btn" onClick={() => { setIsToolsSidebarOpen(false); setIsHangingPanelOpen(true); }}>Hanging protocols<small>{activeProtocol ? `${activeProtocol.modality} · ${activeProtocol.layout.toUpperCase()}` : `Manual · ${state.layoutMode.toUpperCase()}`}</small></button></section>}
            {state.isLoaded && <><Toolbar
              windowLevel={state.windowLevel}
              onWindowLevelChange={setWindowLevel}
              modality={activeViewport?.series?.modality}
              mouseToolBindings={mouseToolBindings}
              onMouseToolChange={setMouseToolBinding}
              shiftMouseToolBindings={shiftMouseToolBindings}
              onShiftMouseToolChange={setShiftMouseToolBinding}
            />{config.downloadEnabled && activeStudy && <DownloadButton study={activeStudy} currentSeries={activeViewport?.series || null} />}</>}
          </aside>
      </div>

      {state.isLoaded && isMobileToolsOpen && <div id="mobile-tools-menu" className="mobile-tools-menu">
        <AnnotationToolbar
          mobile
          activeTool={mouseToolBindings.primary}
          onToolChange={toolName => {
            handleToolChange(toolName);
            setIsMobileToolsOpen(false);
          }}
          onResetView={() => {
            resetView();
            setIsMobileToolsOpen(false);
          }}
          onInvertColors={() => {
            invertColors();
            setIsMobileToolsOpen(false);
          }}
          onUndo={() => {
            handleUndo();
            setIsMobileToolsOpen(false);
          }}
          onReferenceLinesToggle={referenceLinesAvailable ? () => {
            handleReferenceLinesToggle();
            setIsMobileToolsOpen(false);
          } : undefined}
          referenceLinesEnabled={referenceLinesEnabled}
          viewportLinkControls={<ViewportLinkControls mobile viewports={state.viewports} activeViewportId={state.activeViewportId} links={viewportLinks} onToggleLink={toggleViewportLink} />}
          layout={state.layoutMode}
          onLayoutChange={layout => {
            handleLayoutChange(layout);
            setIsMobileToolsOpen(false);
          }}
          toolsSidebarOpen={isToolsSidebarOpen}
          onToolsToggle={() => {
            setIsToolsSidebarOpen(previous => !previous);
            setIsMobileToolsOpen(false);
          }}
        />
      </div>}
      {state.isLoaded && <div className="mobile-toolbar-shell">
        <button
          type="button"
          className="mobile-toolbar-brand"
          onClick={() => setIsMobileToolsOpen(previous => !previous)}
          aria-controls="mobile-tools-menu"
          aria-expanded={isMobileToolsOpen}
          aria-label="Abrir herramientas de medición"
        >NextViewer</button>
      </div>}

      {!shareAccess && <HangingProtocolsPanel open={isHangingPanelOpen} canEdit={canEditProtocols} personalProtocols={personalProtocols} onClose={() => setIsHangingPanelOpen(false)} onProtocolsChanged={protocols => { appliedStudyRef.current = ''; setPersonalProtocols(protocols); }} onApply={handleProtocolApply} />}
      {canInspectDicomTags && dicomTagsTarget && <DicomTagsModal target={dicomTagsTarget} onClose={closeDicomTags} />}
    </div>
  );
}
