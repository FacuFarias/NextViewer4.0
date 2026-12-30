import { getRenderingEngine, VolumeViewport, utilities as cornerstoneUtilities, type Viewport } from '@cornerstonejs/core';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClinicalViewportState, DicomSeries, DicomStudy } from '../types/dicom';
import type { GridLayout, HangingAssignment, HangingProtocol } from '../types/hangingProtocol';
import { CLINICAL_MOUSE_TOOLS, type ClinicalMouseTool, type PrimaryTool } from '../types/tools';
import type { PresentationState } from '../types/presentationState';
import { dicomWebService } from '../services/dicomWeb';
import { downloadSeriesAsZip } from '../services/download';
import { firstKeyImageIndex, listViewerKeyImages, markViewerKeyImage, matchesImage, type KeyImage } from '../services/keyImages';
import { getConfig } from '../services/config';
import { selectPriorStudies } from '../services/priorStudies';
import { getViewportStudyNotes } from '../services/studyNotes';
import { isClinicalImageModality, isSeriesMprCapable, resolveViewerModality } from '../services/viewerModality';
import {
  assignSeries, layoutSlotCount, listPersonalProtocols, protocolStages, resolvePrimaryModality, selectHangingProtocol,
} from '../services/hangingProtocols';
import { hasPersonalizationAccess, type RelatedImagesContext } from '../services/tokenHandoff';
import SameDayImagesWarning from './SameDayImagesWarning';
import { useDicomViewer } from '../hooks/useDicomViewer';
import DicomOverlay from './DicomOverlay';
import PriorStudyWarning from './PriorStudyWarning';
import ViewportLinkControls from './ViewportLinkControls';
import DicomTagsPanel from './DicomTagsPanel';
import type { DicomTagsTarget } from '../types/dicomTags';
import DownloadButton from './DownloadButton';
import HangingProtocolsPanel from './HangingProtocolsPanel';
import {
  IconCircle, IconKeyImage, IconLength, IconLink, IconMagnify, IconMeasurements, IconMPR, IconPan,
  IconSettings, IconWindowLevel, IconZoom,
} from './Icons';
import MPRView, { AXIAL_VIEWPORT_ID, SAGITTAL_VIEWPORT_ID, CORONAL_VIEWPORT_ID } from './MPRView';
import ViewportDisplayOverlay from './ViewportDisplayOverlay';
import ViewerAuxiliaryDialog, { type AuxiliaryDialogKind } from './ViewerAuxiliaryDialog';
import WindowPresetSettingsPanel from './WindowPresetSettingsPanel';
import { applyCameraAction, resetViewportCamera, type CameraAction } from '../services/viewportActions';
import { cornerstoneTools } from '../services/cornerstone';
import { useCinePlayback } from '../hooks/useCinePlayback';
import MeasurementsPanel from './MeasurementsPanel';
import ResizeHandle from './ResizeHandle';
import SeriesPanel, { PatientInfo, SERIES_DRAG_MIME } from './SeriesPanel';
import Toolbar, { AnnotationToolbar } from './Toolbar';
import ViewerSettingsModal, { type SettingsTabId } from './ViewerSettingsModal';
import ShortcutSettingsPanel from './ShortcutSettingsPanel';
import { useViewerPreferences } from '../hooks/useViewerPreferences';
import {
  findShortcutAction, formatShortcutKeys, shortcutFromEvent, PRESET_SHORTCUTS, type ShortcutAction,
} from '../services/keyboardShortcuts';
import ViewerContextMenu, { type MenuPosition } from './ViewerContextMenu';

const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 500;
const MOBILE_VIEWER_QUERY = '(max-width: 900px)';

interface DicomViewerProps {
  studyInstanceUID: string;
  shareAccess: boolean;
  clinicalAccess: boolean;
  relatedImages?: RelatedImagesContext;
}

interface LayoutSnapshot {
  layout: HangingProtocol['layout'];
  assignments: HangingAssignment[];
  activeProtocol: HangingProtocol | null;
  stageIndex: number;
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

type ContextMenuTarget = MenuPosition & (
  | { kind: 'series'; studyUID: string; series: DicomSeries }
  | { kind: 'image'; viewport: ClinicalViewportState }
  | { kind: 'mpr' }
);

function menuPosition(event: React.MouseEvent<HTMLElement> | React.KeyboardEvent<HTMLElement>): MenuPosition {
  const bounds = event.currentTarget.getBoundingClientRect();
  return {
    x: ('clientX' in event && event.clientX) || bounds.left + 12,
    y: ('clientY' in event && event.clientY) || bounds.top + 12,
    trigger: event.currentTarget,
  };
}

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

export default function DicomViewer({ studyInstanceUID, shareAccess, clinicalAccess, relatedImages }: DicomViewerProps) {
  const {
    state, instanceStudyNotes, instanceProgress, registerViewportElement, applyProtocolLayout, loadSeries, selectViewport,
    getSeriesWithInstances, addPresentationStates, getDisplayedViewportInstance,
    setWindowLevel, resetWindowLevel, resetView, invertColors, getRenderViewport, clearImageAnnotations, mouseToolBindings, setPrimaryTool, setMouseToolBinding,
    shiftMouseToolBindings, setShiftMouseToolBinding, applyMousePreferences,
    setImageIndex, undoLastAnnotation, redoLastAnnotation, referenceLinesEnabled, setReferenceLinesEnabled,
    measurements, completedMeasurementUID, selectMeasurement, removeMeasurement, removeSelectedMeasurements, presentationStates,
    activePresentationStateUID, applyPresentationState, savePresentationState, deletePresentationState, isSavingPresentationState,
    viewportLinks, toggleViewportLink,
  } = useDicomViewer(studyInstanceUID);
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({});
  const [priorStudies, setPriorStudies] = useState<DicomStudy[]>([]);
  const [isLoadingPriors, setIsLoadingPriors] = useState(false);
  const [priorStudiesError, setPriorStudiesError] = useState<string | null>(null);
  const [leftSidebarWidth, setLeftSidebarWidth] = useState(280);
  const [rightSidebarWidth, setRightSidebarWidth] = useState(240);
  const [isMeasurementsOpen, setIsMeasurementsOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isMobileToolsOpen, setIsMobileToolsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('general');
  const [personalProtocols, setPersonalProtocols] = useState<HangingProtocol[]>([]);
  const [protocolsReady, setProtocolsReady] = useState(false);
  const [activeProtocol, setActiveProtocol] = useState<HangingProtocol | null>(null);
  const [stageIndex, setStageIndex] = useState(0);
  const [layoutHistory, setLayoutHistory] = useState<LayoutSnapshot[]>([]);
  const [dragOverViewportId, setDragOverViewportId] = useState<string | null>(null);
  const [showOverlays, setShowOverlays] = useState(true);
  const [showAnnotations, setShowAnnotations] = useState(true);
  const [showScale, setShowScale] = useState(false);
  const [alternateToolset, setAlternateToolset] = useState(false);
  const [focusedMprViewport, setFocusedMprViewport] = useState<string | null>(null);
  const [auxiliaryDialog, setAuxiliaryDialog] = useState<AuxiliaryDialogKind | null>(null);
  const [downloadShortcutOpen, setDownloadShortcutOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuTarget | null>(null);
  const closeContextMenu = useCallback(() => setContextMenu(null), []);
  const [keyImagesByStudy, setKeyImagesByStudy] = useState<Record<string, KeyImage[]>>({});
  const imageMarkerScope = useRef<{ controller: AbortController; requested: Set<string> } | null>(null);
  const rightClickGesture = useRef<{ pointerId: number; target: HTMLElement; x: number; y: number; dragged: boolean } | null>(null);
  const downloadingSeries = useRef(false);
  useEffect(() => {
    setIsSettingsOpen(false);
    setAuxiliaryDialog(null);
    setFocusedMprViewport(null);
    setIsMeasurementsOpen(false);
    closeContextMenu();
  }, [closeContextMenu, studyInstanceUID]);
  const [viewportColumnRatios, setViewportColumnRatios] = useState<number[]>([1]);
  const [viewportRowRatios, setViewportRowRatios] = useState<number[]>([1]);
  const [isMobileViewport, setIsMobileViewport] = useState(() => window.matchMedia(MOBILE_VIEWER_QUERY).matches);
  const appliedStudyRef = useRef('');
  const viewportRatioStudyRef = useRef<string | undefined>(undefined);
  const horizontalViewportGridRef = useRef<HTMLDivElement | null>(null);
  const config = getConfig();
  const canInspectDicomTags = clinicalAccess && !shareAccess;
  const canDownloadStudy = config.downloadEnabled && clinicalAccess && !shareAccess;
  const canEditProtocols = !shareAccess && hasPersonalizationAccess();
  const canPersistPreferences = useMemo(() => !shareAccess && hasPersonalizationAccess(), [shareAccess, studyInstanceUID]);
  const viewerPreferences = useViewerPreferences(canPersistPreferences, studyInstanceUID);
  const shortcutBindings = viewerPreferences.preferences.shortcuts;
  const savedMouseBindings = viewerPreferences.preferences.mouseToolBindings;
  const savedShiftBindings = viewerPreferences.preferences.shiftMouseToolBindings;
  useEffect(() => {
    applyMousePreferences(savedMouseBindings, savedShiftBindings);
    setAlternateToolset(false);
  }, [applyMousePreferences, savedMouseBindings, savedShiftBindings]);
  const canMarkKeyImages = clinicalAccess && canEditProtocols;
  const activeViewport = useMemo(
    () => state.viewports.find(viewport => viewport.id === state.activeViewportId) || state.viewports[0],
    [state.activeViewportId, state.viewports]
  );
  const activeSeries = activeViewport?.series || null;

  const loadImageMarkers = useCallback((studyUID: string) => {
    const scope = imageMarkerScope.current;
    if (!scope || shareAccess || scope.requested.has(studyUID)) return;
    scope.requested.add(studyUID);
    const { signal } = scope.controller;
    const requests = [dicomWebService.getPacsKeyImages(studyUID, signal)];
    if (canMarkKeyImages && studyUID === studyInstanceUID) requests.push(listViewerKeyImages(studyUID, signal));
    void Promise.allSettled(requests).then(results => {
      if (signal.aborted) return;
      const images = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
      setKeyImagesByStudy(previous => ({
        ...previous, [studyUID]: [
          ...(previous[studyUID] || []),
          ...images.filter(image => !previous[studyUID]?.some(saved =>
            saved.sopInstanceUID === image.sopInstanceUID && saved.frameNumber === image.frameNumber)),
        ],
      }));
      if (results.some(result => result.status === 'rejected')) scope.requested.delete(studyUID);
    });
    if (studyUID !== studyInstanceUID) {
      void dicomWebService.getPresentationStates(studyUID, false).then(items => {
        if (!signal.aborted) addPresentationStates(items);
      }).catch(() => { if (!signal.aborted) scope.requested.delete(studyUID); });
    }
  }, [addPresentationStates, canMarkKeyImages, shareAccess, studyInstanceUID]);

  useEffect(() => {
    const controller = new AbortController();
    imageMarkerScope.current = { controller, requested: new Set() };
    setKeyImagesByStudy({});
    loadImageMarkers(studyInstanceUID);
    return () => controller.abort();
  }, [loadImageMarkers, studyInstanceUID]);
  const availableStudies = useMemo(
    () => state.currentStudy ? [state.currentStudy, ...priorStudies] : [],
    [priorStudies, state.currentStudy]
  );
  const activeStudy = useMemo(() => {
    const activeStudyUID = activeSeries?.studyInstanceUID || state.currentStudy?.studyInstanceUID;
    return availableStudies.find(study => study.studyInstanceUID === activeStudyUID) || state.currentStudy;
  }, [activeSeries?.studyInstanceUID, availableStudies, state.currentStudy]);
  const downloadableStudy = canDownloadStudy && state.currentStudy?.studyInstanceUID === studyInstanceUID
    ? activeStudy
    : null;
  const mprCapable = Boolean(config.mprEnabled && activeSeries && isSeriesMprCapable(activeSeries));
  const mprActive = state.layoutMode === 'mpr';
  useEffect(() => { if (!mprActive) setFocusedMprViewport(null); }, [mprActive]);
  const cine = useCinePlayback({
    viewportId: activeViewport?.id, seriesUID: activeSeries?.seriesInstanceUID,
    imageIndex: activeViewport?.imageIndex || 0, imageCount: activeSeries?.instances.length || 0,
    enabled: Boolean(activeViewport?.isLoaded && !focusedMprViewport), setImageIndex,
  });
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
      activeProtocol, stageIndex,
      columnRatios: [...viewportColumnRatios],
      rowRatios: [...viewportRowRatios],
    }]);
  }, [activeProtocol, stageIndex, state.layoutMode, state.viewports, viewportColumnRatios, viewportRowRatios]);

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
    if (!isMeasurementsOpen && !isMobileToolsOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMeasurementsOpen(false);
        setIsMobileToolsOpen(false);
      }
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [isMobileToolsOpen, isMeasurementsOpen]);

  const applyProtocol = useCallback((protocol: HangingProtocol, allowMpr = false, index = 0) => {
    if (!state.currentStudy) return;
    const stage = protocolStages(protocol)[index];
    if (!stage) return;
    const layout = !allowMpr && stage.layout === 'mpr' ? '1x1' : stage.layout;
    const effectiveProtocol = { ...protocol, layout: layout as HangingProtocol['layout'], viewportRules: stage.viewportRules };
    setActiveProtocol(protocol);
    setStageIndex(index);
    setFocusedMprViewport(null);
    resetViewportRatios(layout);
    applyProtocolLayout(effectiveProtocol.layout, assignSeries(effectiveProtocol, state.currentStudy.series));
  }, [applyProtocolLayout, resetViewportRatios, state.currentStudy]);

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
    setActiveProtocol(null);
    setStageIndex(0);
    setFocusedMprViewport(null);
    resetViewportRatios(nextLayout);
    applyProtocolLayout(nextLayout, [{
      slot: 0,
      label: 'Serie principal',
      series: activeSeries,
    }]);
  }, [activeSeries, applyProtocolLayout, config.mprEnabled, mprActive, mprCapable, recordLayoutSnapshot, resetViewportRatios]);
  const cancelCurrentManipulation = useCallback(() => {
    if (!cornerstoneTools.state.isInteractingWithTool) return;
    const viewport = focusedMprViewport
      ? getRenderingEngine('mpr-rendering-engine')?.getViewport(focusedMprViewport)
      : activeViewport && getRenderViewport(activeViewport.id);
    if (viewport?.element) cornerstoneTools.cancelActiveManipulations(viewport.element);
  }, [activeViewport, focusedMprViewport, getRenderViewport]);

  const handleToolChange = useCallback((toolName: PrimaryTool) => {
    if (toolName !== mouseToolBindings.primary) cancelCurrentManipulation();
    if (!['StackScroll', 'Zoom', 'Magnify', 'WindowLevel', 'Pan', 'KeyImage', 'Link'].includes(toolName)) setShowAnnotations(true);
    setPrimaryTool(toolName);
  }, [cancelCurrentManipulation, mouseToolBindings.primary, setPrimaryTool]);
  const handleReferenceLinesToggle = useCallback(() => {
    if (!referenceLinesAvailable) return;
    setReferenceLinesEnabled(!referenceLinesEnabled, preferredReferenceViewportId);
  }, [preferredReferenceViewportId, referenceLinesAvailable, referenceLinesEnabled, setReferenceLinesEnabled]);
  const handlePresentationStateSave = useCallback(async (previous?: PresentationState) => {
    if (shareAccess) return;
    try {
      await savePresentationState(previous);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : previous ? 'No se pudo actualizar el PR.' : 'No se pudo guardar el PR.');
    }
  }, [savePresentationState, shareAccess]);
  const resizeLeft = useCallback((delta: number) => setLeftSidebarWidth(previous => Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, previous + delta))), []);
  const resizeRight = useCallback((delta: number) => setRightSidebarWidth(previous => Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, previous + delta))), []);
  const finishResize = useCallback(() => window.dispatchEvent(new Event('resize')), []);

  const handleProtocolApply = useCallback((protocol: HangingProtocol) => {
    if (!state.currentStudy || protocol.modality !== resolvePrimaryModality(state.currentStudy)) return;
    recordLayoutSnapshot();
    applyProtocol(protocol, true);
  }, [applyProtocol, recordLayoutSnapshot, state.currentStudy]);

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
    setStageIndex(0);
    setFocusedMprViewport(null);
    resetViewportRatios(layout);
    applyProtocolLayout(layout, assignments);
  }, [applyProtocolLayout, recordLayoutSnapshot, resetViewportRatios, state.currentStudy, state.layoutMode, state.viewports]);

  const handleUndoLayout = useCallback(() => {
    if (!state.currentStudy || !layoutHistory.length) return;
    const snapshot = layoutHistory[layoutHistory.length - 1];
    setLayoutHistory(previous => previous.slice(0, -1));
    setActiveProtocol(snapshot.activeProtocol);
    setStageIndex(snapshot.stageIndex);
    setFocusedMprViewport(null);
    setViewportColumnRatios(snapshot.columnRatios);
    setViewportRowRatios(snapshot.rowRatios);
    applyProtocolLayout(snapshot.layout, snapshot.assignments);
  }, [applyProtocolLayout, layoutHistory, state.currentStudy]);

  const handleUndo = useCallback(() => {
    if (!undoLastAnnotation()) handleUndoLayout();
  }, [handleUndoLayout, undoLastAnnotation]);

  const toggleMeasurements = useCallback(() => {
    setIsMobileToolsOpen(false);
    setIsMeasurementsOpen(previous => !previous);
  }, []);

  const getCurrentViewport = (): Viewport | undefined => {
    if (mprActive && focusedMprViewport) return getRenderingEngine('mpr-rendering-engine')?.getViewport(focusedMprViewport);
    return activeViewport ? getRenderViewport(activeViewport.id) : undefined;
  };

  const applyCurrentWindowLevel = (width: number, center: number) => {
    const viewport = getCurrentViewport();
    if (viewport instanceof VolumeViewport) {
      viewport.setProperties({ voiRange: { lower: center - width / 2, upper: center + width / 2 } });
      viewport.render();
    } else setWindowLevel(width, center);
  };

  const resetCurrentWindowLevel = () => {
    if (getCurrentViewport() instanceof VolumeViewport && activeViewport?.instance) {
      const instance = activeViewport.instance;
      const width = instance.windowWidth || 2 ** (instance.bitsStored || instance.bitsAllocated || 12);
      applyCurrentWindowLevel(width, instance.windowCenter ?? width / 2);
    } else resetWindowLevel();
  };

  const resetCurrentView = () => {
    const viewport = getCurrentViewport();
    if (viewport instanceof VolumeViewport) {
      resetCurrentWindowLevel();
      viewport.setProperties({ invert: false });
      resetViewportCamera(viewport);
    } else resetView();
  };

  const invertCurrentView = () => {
    const viewport = getCurrentViewport();
    if (viewport instanceof VolumeViewport) {
      viewport.setProperties({ invert: !viewport.getProperties().invert });
      viewport.render();
    } else invertColors();
  };

  const navigateImage = (direction: number | 'first' | 'last') => {
    cine.stop();
    const viewport = getCurrentViewport();
    if (viewport instanceof VolumeViewport) {
      const index = viewport.getSliceIndex();
      const delta = direction === 'first' ? -index : direction === 'last' ? viewport.getNumberOfSlices() - index - 1 : direction;
      if (delta) cornerstoneUtilities.scroll(viewport, { delta });
    } else if (activeViewport && activeSeries?.instances.length) {
      const index = direction === 'first' ? 0 : direction === 'last' ? activeSeries.instances.length - 1 : activeViewport.imageIndex + direction;
      void setImageIndex(index);
    }
  };

  const changePanel = (direction: number) => {
    if (mprActive && mprAvailable && !isMobileViewport && activeViewport) {
      const ids = [activeViewport.id, AXIAL_VIEWPORT_ID, SAGITTAL_VIEWPORT_ID, CORONAL_VIEWPORT_ID];
      const current = Math.max(0, ids.indexOf(focusedMprViewport || activeViewport.id));
      const next = ids[(current + direction + ids.length) % ids.length];
      setFocusedMprViewport(next === activeViewport.id ? null : next);
      return;
    }
    const index = state.viewports.findIndex(viewport => viewport.id === state.activeViewportId);
    if (index >= 0 && state.viewports.length) selectViewport(state.viewports[(index + direction + state.viewports.length) % state.viewports.length].id);
  };

  const changeHangingStage = (direction: number) => {
    if (!activeProtocol) return;
    const index = stageIndex + direction;
    if (index < 0 || index >= protocolStages(activeProtocol).length) return;
    recordLayoutSnapshot();
    applyProtocol(activeProtocol, true, index);
  };

  const defaultToolset = () => {
    cancelCurrentManipulation();
    applyMousePreferences(savedMouseBindings, savedShiftBindings);
    setAlternateToolset(false);
    setIsMeasurementsOpen(false);
    setIsMobileToolsOpen(false);
  };
  const toggleToolset = () => {
    cancelCurrentManipulation();
    applyMousePreferences(alternateToolset ? savedMouseBindings : savedShiftBindings, alternateToolset ? savedShiftBindings : savedMouseBindings);
    setAlternateToolset(!alternateToolset);
  };

  const getLinkPartner = (viewport: ClinicalViewportState) => {
    if (!viewport.isLoaded || (viewport.series?.instances.length || 0) < 2) return;
    const link = viewportLinks.find(item => item.leftId === viewport.id || item.rightId === viewport.id);
    if (link) return link.leftId === viewport.id ? link.rightId : link.leftId;
    return state.viewports.find(item => item.id !== viewport.id && item.isLoaded && (item.series?.instances.length || 0) > 1)?.id;
  };

  const toggleActiveLink = (viewport = activeViewport) => {
    if (!viewport) return;
    const partner = getLinkPartner(viewport);
    if (partner) toggleViewportLink(viewport.id, partner);
  };

  const clearCurrentAnnotations = () => {
    const viewport = getCurrentViewport();
    if (!(viewport instanceof VolumeViewport)) { clearImageAnnotations(); return; }
    const annotations = cornerstoneTools.annotation.state.getAllAnnotations().filter(item =>
      item.metadata?.toolName && CLINICAL_MOUSE_TOOLS.includes(item.metadata.toolName as ClinicalMouseTool) &&
      viewport.isReferenceViewable(item.metadata));
    if (!annotations.length || !window.confirm('¿Eliminar las anotaciones de la imagen activa?')) return;
    cancelCurrentManipulation();
    annotations.forEach(item => { if (item.annotationUID) removeMeasurement(item.annotationUID); });
    viewport.render();
  };

  useEffect(() => {
    let changed = false;
    for (const annotation of cornerstoneTools.annotation.state.getAllAnnotations()) {
      if (!annotation.annotationUID || !CLINICAL_MOUSE_TOOLS.includes(annotation.metadata?.toolName as ClinicalMouseTool)) continue;
      if (cornerstoneTools.annotation.visibility.isAnnotationVisible(annotation.annotationUID) !== showAnnotations) {
        cornerstoneTools.annotation.visibility.setAnnotationVisibility(annotation.annotationUID, showAnnotations);
        changed = true;
      }
    }
    if (changed) {
      getRenderingEngine('clinicalRenderingEngine')?.render();
      getRenderingEngine('mpr-rendering-engine')?.render();
    }
  }, [showAnnotations, measurements]);

  const openSeriesContextMenu = (event: React.MouseEvent<HTMLElement>, studyUID: string, series: DicomSeries) => {
    event.preventDefault();
    loadImageMarkers(studyUID);
    setContextMenu({ ...menuPosition(event), kind: 'series', studyUID, series });
  };

  const imageMenuEvents = (viewport?: ClinicalViewportState): React.HTMLAttributes<HTMLDivElement> => {
    const open = (position: MenuPosition) => {
      if (viewport && !getDisplayedViewportInstance(viewport.id)) return;
      setContextMenu(viewport ? { ...position, kind: 'image', viewport } : { ...position, kind: 'mpr' });
    };
    return {
      onPointerDownCapture: event => {
        if (event.button !== 2) return;
        rightClickGesture.current = {
          pointerId: event.pointerId, target: event.currentTarget, x: event.clientX, y: event.clientY, dragged: false,
        };
      },
      onPointerMove: event => {
        const gesture = rightClickGesture.current;
        if (gesture?.pointerId === event.pointerId && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > 5) {
          gesture.dragged = true;
        }
      },
      onPointerCancel: () => { rightClickGesture.current = null; },
      onPointerUp: event => {
        const gesture = rightClickGesture.current;
        if (event.button !== 2 || gesture?.pointerId !== event.pointerId) return;
        rightClickGesture.current = null;
        if (gesture.target === event.currentTarget && !gesture.dragged &&
          Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) <= 5) {
          open(menuPosition(event));
        }
      },
      onKeyDown: event => {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
        event.preventDefault();
        event.stopPropagation();
        open(menuPosition(event));
      },
    };
  };

  const seriesContext = contextMenu?.kind === 'series' ? contextMenu : null;
  const seriesUID = seriesContext?.series.seriesInstanceUID;
  const contextStudyUID = seriesContext?.studyUID;
  const measuredPresentationStates = presentationStates.filter(item =>
    item.studyInstanceUID === contextStudyUID && item.referencedSeriesInstanceUID === seriesUID && item.graphics.length > 0);
  const measuredImages = [
    ...measurements.flatMap(item => item.sopInstanceUID && item.studyInstanceUID === contextStudyUID &&
      item.seriesInstanceUID === seriesUID ? [{ sopInstanceUID: item.sopInstanceUID, frameNumber: item.frameNumber }] : []),
    ...measuredPresentationStates.map(item => ({ sopInstanceUID: item.referencedSopInstanceUID, frameNumber: item.referencedFrameNumber })),
  ];
  const markedImages = contextStudyUID ? (keyImagesByStudy[contextStudyUID] || []).filter(item => item.seriesInstanceUID === seriesUID) : [];
  const hasKeyImageTarget = measuredImages.length > 0 || markedImages.length > 0;

  const goToKeyImage = async () => {
    if (!seriesContext || !hasKeyImageTarget) return;
    const scope = imageMarkerScope.current;
    try {
      const series = await getSeriesWithInstances(seriesContext.studyUID, seriesContext.series);
      if (scope?.controller.signal.aborted) return;
      const index = firstKeyImageIndex(series.instances, measuredImages, markedImages);
      if (index < 0) {
        window.alert('Las imágenes clave o con mediciones de esta serie ya no están disponibles.');
        return;
      }
      const alreadyDisplayed = state.viewports.find(viewport => viewport.isLoaded &&
        viewport.series?.seriesInstanceUID === series.seriesInstanceUID && viewport.series.studyInstanceUID === seriesContext.studyUID);
      const viewportId = alreadyDisplayed?.id || state.activeViewportId;
      selectViewport(viewportId);
      const displayed = alreadyDisplayed
        ? await setImageIndex(index, viewportId)
        : await loadSeries(seriesContext.studyUID, series, viewportId, index);
      if (!displayed || scope?.controller.signal.aborted) return;
      const instance = series.instances[index];
      const saved = measuredPresentationStates.find(item => matchesImage({
        sopInstanceUID: item.referencedSopInstanceUID, frameNumber: item.referencedFrameNumber,
      }, instance));
      const samePresentation = saved?.sopInstanceUID === activePresentationStateUID &&
        viewportId === state.activeViewportId && alreadyDisplayed?.imageIndex === index;
      if (saved && !samePresentation) applyPresentationState(saved, viewportId);
      setIsMeasurementsOpen(true);
    } catch (error) {
      if (!scope?.controller.signal.aborted) window.alert(error instanceof Error ? error.message : 'No se pudo abrir la imagen clave.');
    }
  };

  const downloadContextSeries = async () => {
    if (!seriesContext || !canDownloadStudy || downloadingSeries.current) return;
    downloadingSeries.current = true;
    try {
      const series = await getSeriesWithInstances(seriesContext.studyUID, seriesContext.series);
      await downloadSeriesAsZip(seriesContext.studyUID, series);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'No se pudo descargar la serie.');
    } finally {
      downloadingSeries.current = false;
    }
  };

  const canMarkViewport = (viewport: ClinicalViewportState) =>
    canMarkKeyImages && viewport.series && (viewport.series.studyInstanceUID || state.currentStudy?.studyInstanceUID) === studyInstanceUID;

  const markDisplayedImage = async (viewport: ClinicalViewportState) => {
    const scope = imageMarkerScope.current;
    const instance = getDisplayedViewportInstance(viewport.id);
    if (!scope || !instance || !viewport.series || !canMarkViewport(viewport) ||
      keyImagesByStudy[studyInstanceUID]?.some(item => matchesImage(item, instance))) return;
    const image: KeyImage = {
      seriesInstanceUID: viewport.series.seriesInstanceUID,
      sopInstanceUID: instance.sopInstanceUID,
      frameNumber: instance.frameNumber ?? 1,
    };
    try {
      const marked = await markViewerKeyImage(studyInstanceUID, image, scope.controller.signal);
      if (scope.controller.signal.aborted) return;
      setKeyImagesByStudy(previous => {
        const images = previous[studyInstanceUID] || [];
        if (images.some(item => item.sopInstanceUID === marked.sopInstanceUID && item.frameNumber === marked.frameNumber)) return previous;
        return { ...previous, [studyInstanceUID]: [...images, marked] };
      });
    } catch (error) {
      if (!scope.controller.signal.aborted) window.alert(error instanceof Error ? error.message : 'No se pudo marcar la imagen clave.');
    }
  };

  const renderStackViewport = (viewport: typeof activeViewport, gridPosition?: ViewportGridPosition) => {
    if (!viewport) return null;
    const modality = resolveViewerModality(viewport.series?.modality, state.currentStudy?.modality, viewport.instance?.modality);
    const viewportStudyUID = viewport.series?.studyInstanceUID || state.currentStudy?.studyInstanceUID;
    const isPriorStudy = Boolean(viewport.series && viewportStudyUID && viewportStudyUID !== studyInstanceUID);
    const viewportStudy = availableStudies.find(study => study.studyInstanceUID === viewportStudyUID);
    const instance = viewport.instance;
    const isKeyImage = instance && viewportStudyUID && keyImagesByStudy[viewportStudyUID]?.some(item => matchesImage(item, instance));
    const scrollLink = viewportLinks.find(link => link.leftId === viewport.id || link.rightId === viewport.id);
    const partner = scrollLink && state.viewports.find(item => item.id === (scrollLink.leftId === viewport.id ? scrollLink.rightId : scrollLink.leftId));
    const primary = mouseToolBindings.primary;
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
          // Keep the middle button's drag in the viewer instead of starting browser autoscroll.
          if (event.button === 1) event.preventDefault();
          const bindings = event.shiftKey ? shiftMouseToolBindings : mouseToolBindings;
          const button = event.button === 0 ? 'primary' : event.button === 1 ? 'auxiliary' : 'secondary';
          if (state.activeViewportId !== viewport.id && bindings[button] === 'Length') {
            // Select before Cornerstone receives the event and starts a measurement.
            event.preventDefault();
            event.stopPropagation();
            selectViewport(viewport.id);
          }
        }}
        onMouseDown={() => { setFocusedMprViewport(null); selectViewport(viewport.id); }}
        onContextMenu={event => event.preventDefault()}
        onDragOver={event => handleViewportDragOver(event, viewport.id)}
        onDragLeave={event => handleViewportDragLeave(event, viewport.id)}
        onDrop={event => handleViewportDrop(event, viewport.id)}
      >
        <div className="viewport-area">
          <div className="viewport-container" tabIndex={viewport.instance ? 0 : undefined} aria-label="Imagen DICOM"
            {...imageMenuEvents(viewport)}
            onClick={event => {
              if (event.button !== 0 || event.shiftKey) return;
              if (primary === 'KeyImage') void markDisplayedImage(viewport);
              if (primary === 'Link') toggleActiveLink(viewport);
            }}
          >
            <PriorStudyWarning currentStudyInstanceUID={studyInstanceUID}
              displayedStudyInstanceUID={viewport.series ? viewportStudyUID : undefined}
              studyDate={viewportStudy?.studyDate} studyDescription={viewportStudy?.studyDescription} />
            <div
              ref={element => registerViewportElement(viewport.id, element)}
              id={viewport.id}
              className="dicom-viewport"
            >
              {!viewport.series && !state.isLoading && <div className="placeholder"><p>Sin serie coincidente</p></div>}
            </div>
            {dragOverViewportId === viewport.id && <div className="viewport-drop-hint">Soltar serie aquí</div>}
            {viewport.label && <span className="clinical-viewport-label">{viewport.label}</span>}
            {partner && <span className="viewport-link-badge">Link ↔ V{partner.slot + 1}{scrollLink?.automatic ? ' · AUTO' : ''}</span>}
            {viewport.isLoaded && <ViewportDisplayOverlay viewportId={viewport.id} showScale={showScale} pixelSpacing={instance?.pixelSpacing} />}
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
            {isKeyImage && <span className="viewport-key-image-badge">Imagen clave</span>}
          </div>
        )}
      </section>
    );
  };

  const dicomTagsTarget: DicomTagsTarget | null = activeViewport?.isLoaded && activeViewport.instance && activeViewport.series && activeStudy
    ? {
      studyInstanceUID: activeViewport.series.studyInstanceUID || activeStudy.studyInstanceUID,
      seriesInstanceUID: activeViewport.series.seriesInstanceUID,
      sopInstanceUID: activeViewport.instance.sopInstanceUID,
      frameNumber: activeViewport.instance.frameNumber,
      description: `Viewport ${mprActive ? 1 : activeViewport.slot + 1} · Serie ${activeViewport.series.seriesNumber} · Imagen ${activeViewport.imageIndex + 1}${activeViewport.instance.frameNumber ? ` · Fotograma ${activeViewport.instance.frameNumber}` : ''}`,
    }
    : null;

  const openSettings = (tab: SettingsTabId = 'general', forDownload = false) => {
    viewerPreferences.beginEditing();
    setIsMobileToolsOpen(false);
    setSettingsTab(tab);
    setDownloadShortcutOpen(forDownload);
    setIsSettingsOpen(true);
  };
  const closeSettings = (confirmDiscard = true) => {
    if (viewerPreferences.saving) return;
    if (viewerPreferences.dirty && confirmDiscard && !window.confirm('¿Descartar los cambios sin guardar?')) return;
    viewerPreferences.beginEditing();
    setIsSettingsOpen(false);
    setDownloadShortcutOpen(false);
  };

  const preferencesDisabled = !viewerPreferences.loaded || viewerPreferences.loading || viewerPreferences.saving;
  const retryPreferences = () => {
    if (viewerPreferences.dirty && !window.confirm('¿Descartar los cambios y cargar las preferencias guardadas?')) return;
    viewerPreferences.reloadPreferences();
  };
  const legacyPreferences = viewerPreferences.legacyPreferences;
  const preferenceStatus = viewerPreferences.loading ? 'Cargando preferencias…'
    : viewerPreferences.saving ? 'Guardando preferencias…'
    : viewerPreferences.error ? viewerPreferences.error
    : viewerPreferences.saved ? (canPersistPreferences ? 'Preferencias guardadas en tu usuario.' : 'Preferencias aplicadas en esta sesión.')
    : viewerPreferences.dirty ? 'Cambios sin guardar'
    : canPersistPreferences ? 'Preferencias asociadas a tu usuario de NextRIS.'
    : 'Preferencias de esta sesión. Abre el estudio desde NextRIS para guardarlas en tu usuario.';

  useEffect(() => {
    if (isSettingsOpen && downloadShortcutOpen && settingsTab === 'general') {
      const frame = requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('#settings-panel-general .download-btn')?.focus());
      return () => cancelAnimationFrame(frame);
    }
  }, [downloadShortcutOpen, isSettingsOpen, settingsTab]);

  useEffect(() => {
    const handleViewerShortcut = (event: KeyboardEvent) => {
      if (!state.isLoaded || event.defaultPrevented || auxiliaryDialog) return;
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, select, [role="menu"], [role="separator"]')) return;
      if (target instanceof HTMLElement && target.isContentEditable) return;
      if (event.key === ' ' && target instanceof Element && target.closest('button, a, [role="button"]')) return;
      const key = shortcutFromEvent(event);
      const action = key && findShortcutAction(shortcutBindings, key);
      if (!action) return;
      if (isSettingsOpen) {
        if (downloadShortcutOpen && settingsTab === 'general' && action === 'toggleDownload') {
          event.preventDefault();
          event.stopImmediatePropagation();
          closeSettings();
        }
        return;
      }
      if (target instanceof Element && target.closest('dialog[open]')) return;
      if (event.key === 'Escape' && document.querySelector('.layout-selector.open, .mouse-tool-selector.open, .measurement-selector.open, .viewport-link-popup, .viewer-context-menu')) return;
      if (action === 'deleteMeasurement') {
        if (cornerstoneTools.state.isInteractingWithTool) return;
        if (removeSelectedMeasurements()) { event.preventDefault(); event.stopImmediatePropagation(); }
        return;
      }

      const actions: Partial<Record<ShortcutAction, () => void>> = {
        defaultToolset, toggleToolset,
        nextSeries: () => { cine.stop(); changeActiveSeries(1); },
        previousSeries: () => { cine.stop(); changeActiveSeries(-1); },
        nextImage: () => navigateImage(1), previousImage: () => navigateImage(-1),
        firstImage: () => navigateImage('first'), lastImage: () => navigateImage('last'),
        nextPanel: () => changePanel(1), previousPanel: () => changePanel(-1),
        toggleOverlays: () => setShowOverlays(previous => !previous),
        toggleAnnotations: () => { setShowAnnotations(!showAnnotations); setShowOverlays(!showAnnotations); },
        toggleScale: () => setShowScale(previous => !previous),
        invertColors: invertCurrentView, resetView: resetCurrentView, resetWindowLevel: resetCurrentWindowLevel,
        toggleMpr, referenceLines: handleReferenceLinesToggle, toggleLink: toggleActiveLink,
        toggleCine: cine.togglePlay, toggleCineControls: cine.toggleControls,
        toggleMeasurements, clearAnnotations: clearCurrentAnnotations, undo: handleUndo, redo: redoLastAnnotation,
        savePresentationState: () => {
          if (shareAccess || focusedMprViewport) return;
          const active = presentationStates.find(item => item.sopInstanceUID === activePresentationStateUID);
          void handlePresentationStateSave(active?.canUpdate ? active : undefined);
        },
        openHangingProtocols: () => { if (!shareAccess) openSettings('hanging-protocols'); },
        previousHangingStage: () => changeHangingStage(-1), nextHangingStage: () => changeHangingStage(1),
        toggleDownload: () => { if (downloadableStudy) openSettings('general', true); },
        openDicomDocuments: () => { if (canInspectDicomTags) setAuxiliaryDialog('documents'); },
        viewReport: () => { if (canPersistPreferences && clinicalAccess) setAuxiliaryDialog('report'); },
        openPreferences: () => openSettings(), about: () => setAuxiliaryDialog('about'),
      };
      const cameraActions: CameraAction[] = ['flipHorizontal', 'flipVertical', 'rotateRight', 'rotateLeft',
        'zoomIn', 'zoomOut', 'zoomFit', 'panLeft', 'panRight', 'panUp', 'panDown'];
      const cameraAction = cameraActions.find(name => name === action);
      const presetIndex = PRESET_SHORTCUTS.findIndex(id => id === action);
      const tool = CLINICAL_MOUSE_TOOLS.find(name => name === action);
      const run = actions[action] || (cameraAction ? () => applyCameraAction(getCurrentViewport(), cameraAction)
        : presetIndex >= 0 ? () => {
          const preset = viewerPreferences.preferences.windowLevelPresets[presetIndex];
          applyCurrentWindowLevel(preset.width, preset.center);
        }
        : tool && (config.annotationsEnabled || ['StackScroll', 'Zoom', 'Magnify', 'WindowLevel', 'Pan'].includes(tool))
          ? () => handleToolChange(tool) : undefined);
      if (!run) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat || ['nextSeries', 'previousSeries', 'nextImage', 'previousImage', 'undo', 'redo',
        'panLeft', 'panRight', 'panUp', 'panDown', 'zoomIn', 'zoomOut'].includes(action)) run();
    };
    window.addEventListener('keydown', handleViewerShortcut, true);
    return () => window.removeEventListener('keydown', handleViewerShortcut, true);
  });

  const settingsButton = (
    <button
      type="button"
      className="annotation-icon-btn settings-toolbar-button"
      onClick={() => openSettings()}
      title="Configuración del visor"
      aria-label="Configuración del visor"
      aria-haspopup="dialog"
      aria-controls="viewer-settings-dialog"
    >
      <IconSettings className="annotation-icon" />
    </button>
  );
  const measurementsButton = (
    <button
      type="button"
      className={`toolbar-sync-btn measurements-toolbar-button${isMeasurementsOpen ? ' active' : ''}`}
      onClick={toggleMeasurements}
      title="Mediciones y Presentation State"
      aria-label="Mediciones"
      aria-controls="viewer-measurements-sidebar"
      aria-expanded={isMeasurementsOpen}
    >
      <IconMeasurements className="annotation-icon" />
      <span className="toolbar-button-label">Mediciones</span>
      {completedMeasurementUID && <span key={completedMeasurementUID} className="measurements-toolbar-glow" aria-hidden="true" />}
    </button>
  );

  return (
    <div className="dicom-viewer viewer-mode" onContextMenu={event => event.preventDefault()}>
      <header
        className={`viewer-header compact ${state.layoutMode === '1x2' ? 'layout-1x2' : ''}`}
        style={{ '--viewer-sidebar-width': `${leftSidebarWidth}px` } as React.CSSProperties}
      >
        <div className="header-left"><span className="viewer-brand">NextViewer</span></div>
        {state.isLoaded && !isMobileViewport && <div className="header-center">
          <AnnotationToolbar
            activeTool={mouseToolBindings.primary}
            onToolChange={handleToolChange}
            mouseToolBindings={mouseToolBindings}
            onMouseToolChange={setMouseToolBinding}
            shiftMouseToolBindings={shiftMouseToolBindings}
            onShiftMouseToolChange={setShiftMouseToolBinding}
            onUndo={handleUndo}
            undoShortcut={formatShortcutKeys(shortcutBindings.undo)}
            onReferenceLinesToggle={referenceLinesAvailable ? handleReferenceLinesToggle : undefined}
            referenceLinesEnabled={referenceLinesEnabled}
            viewportLinkControls={<ViewportLinkControls viewports={state.viewports} activeViewportId={state.activeViewportId} links={viewportLinks} onToggleLink={toggleViewportLink} />}
            onResetView={resetCurrentView}
            onInvertColors={invertCurrentView}
            layout={state.layoutMode}
            onLayoutChange={handleLayoutChange}
          >
            {activeSeries && activeSeries.instances.length > 1 && <button type="button" className={cine.playing ? 'toolbar-sync-btn active' : 'toolbar-sync-btn'} onClick={cine.toggleControls} title="Controles de cine" aria-label="Controles de cine">Cine</button>}
            {activeProtocol && protocolStages(activeProtocol).length > 1 && <div className="protocol-stage-toolbar">
              <button type="button" disabled={stageIndex === 0} onClick={() => changeHangingStage(-1)} aria-label="Etapa anterior">‹</button>
              <span>{stageIndex + 1}/{protocolStages(activeProtocol).length}</span>
              <button type="button" disabled={stageIndex + 1 >= protocolStages(activeProtocol).length} onClick={() => changeHangingStage(1)} aria-label="Etapa siguiente">›</button>
            </div>}
            {measurementsButton}
            {settingsButton}
          </AnnotationToolbar>
        </div>}
        <div className="header-right">
          {state.isLoaded && isMobileViewport && activeSeries && activeSeries.instances.length > 1 &&
            <button type="button" className="toolbar-sync-btn" onClick={cine.toggleControls} aria-label="Controles de cine">Cine</button>}
          {state.isLoaded && isMobileViewport && measurementsButton}
          {(state.isLoaded ? isMobileViewport : downloadableStudy) && settingsButton}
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
            aria-controls={isMobileViewport ? 'viewer-settings-dialog' : undefined}
            aria-haspopup={isMobileViewport ? 'dialog' : undefined}
            onClick={() => {
              if (isMobileViewport) openSettings();
            }}
            onKeyDown={event => {
              if (isMobileViewport && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                openSettings();
              }
            }}
          >{state.currentStudy.patientName || state.currentStudy.patientID}</span>}
        </div>
      </header>

      {relatedImages && <SameDayImagesWarning context={relatedImages} />}
      <div className="viewer-content">
        <aside className="series-sidebar" style={{ width: leftSidebarWidth }}>
          {state.currentStudy && <SeriesPanel
            study={state.currentStudy}
            priorStudies={priorStudies}
            currentSeries={activeViewport?.series || null}
            onSeriesSelect={handleSeriesSelect}
            onSeriesContextMenu={openSeriesContextMenu}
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
          {cine.controlsVisible && activeSeries && activeSeries.instances.length > 1 && <div className="cine-controls">
            <button type="button" onClick={cine.togglePlay} disabled={Boolean(focusedMprViewport)} aria-label={cine.playing ? 'Pausar cine' : 'Reproducir cine'}>{cine.playing ? '❚❚' : '▶'}</button>
            <span>{(activeViewport?.imageIndex || 0) + 1}/{activeSeries.instances.length}</span>
            <input type="range" aria-label="Posición de cine" min={0} max={activeSeries.instances.length - 1} value={activeViewport?.imageIndex || 0}
              onChange={event => { cine.stop(); void setImageIndex(Number(event.target.value)); }} />
            <label>FPS <input type="number" min={1} max={60} value={cine.fps}
              onChange={event => cine.setFps(Math.max(1, Math.min(60, Number(event.target.value) || 1)))} /></label>
            <button type="button" onClick={cine.toggleControls} aria-label="Ocultar controles de cine">×</button>
          </div>}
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
                    mouseToolBindings={mouseToolBindings} shiftMouseToolBindings={shiftMouseToolBindings}
                    imageMenuEvents={imageMenuEvents()} onToolChange={handleToolChange} onViewportSelect={setFocusedMprViewport} selectedViewportId={focusedMprViewport} showScale={showScale}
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
        {isMeasurementsOpen && <ResizeHandle direction="left" onResize={resizeRight} onResizeEnd={finishResize} />}
        {isMeasurementsOpen && <button type="button" className="mobile-drawer-backdrop" onClick={() => setIsMeasurementsOpen(false)} aria-label="Cerrar panel de mediciones" />}
        <aside
          id="viewer-measurements-sidebar"
          className={`tools-sidebar tools-sidebar-animated ${isMeasurementsOpen ? 'open' : 'closed'}`}
          style={{ width: isMeasurementsOpen ? rightSidebarWidth : 0 }}
          aria-hidden={!isMeasurementsOpen}
          aria-label="Mediciones y Presentation State"
          onTransitionEnd={finishResize}
        >
          <div className="mobile-drawer-header">
            <strong>Mediciones y Presentation State</strong>
            <button type="button" onClick={() => setIsMeasurementsOpen(false)} aria-label="Cerrar panel de mediciones">×</button>
          </div>
          {state.isLoaded && <MeasurementsPanel
            measurements={measurements}
            currentImageIndex={activeViewport?.imageIndex ?? -1}
            onMeasurementSelect={selectMeasurement}
            onMeasurementRemove={removeMeasurement}
            deleteShortcut={formatShortcutKeys(shortcutBindings.deleteMeasurement)}
            presentationStates={presentationStates}
            activeSopInstanceUID={activeViewport?.instance?.sopInstanceUID}
            activeFrameNumber={activeViewport?.instance?.frameNumber}
            activePresentationStateUID={activePresentationStateUID}
            onPresentationStateApply={applyPresentationState}
            onPresentationStateSave={!shareAccess ? handlePresentationStateSave : undefined}
            onPresentationStateDelete={!shareAccess ? deletePresentationState : undefined}
            isSavingPresentationState={isSavingPresentationState}
          />}
        </aside>
      </div>

      <ViewerSettingsModal
        open={isSettingsOpen}
        onClose={closeSettings}
        saving={viewerPreferences.saving}
        footer={<>
          <div className="viewer-settings-save-status">
            <span role={viewerPreferences.error ? 'alert' : 'status'}
              className={viewerPreferences.error ? 'settings-save-error' : viewerPreferences.dirty ? 'settings-save-pending' : ''}>
              {preferenceStatus}
            </span>
            {(!viewerPreferences.loaded || viewerPreferences.conflict) && !viewerPreferences.loading && (
              <button type="button" className="settings-text-btn" disabled={viewerPreferences.saving} onClick={retryPreferences}>Recargar preferencias</button>
            )}
            {legacyPreferences && !preferencesDisabled && <button type="button" className="settings-text-btn"
              onClick={() => viewerPreferences.changeDraft(legacyPreferences)}>Importar preferencias anteriores de este navegador</button>}
          </div>
          <div className="viewer-settings-save-actions">
            <button type="button" className="settings-cancel-btn" disabled={viewerPreferences.saving} onClick={() => closeSettings(false)}>
              {viewerPreferences.dirty ? 'Cancelar' : 'Cerrar'}
            </button>
            <button type="button" className="settings-save-btn" disabled={!viewerPreferences.canSave} onClick={() => void viewerPreferences.save()}>
              {viewerPreferences.saving ? 'Guardando…' : canPersistPreferences ? 'Guardar preferencias' : 'Aplicar'}
            </button>
          </div>
        </>}
        activeTab={settingsTab}
        onTabChange={setSettingsTab}
        tabs={[
          { id: 'general', label: 'General', content: <div className="settings-general-grid">
            {state.isLoaded && <Toolbar
              windowLevel={state.windowLevel}
              onWindowLevelChange={applyCurrentWindowLevel}
              windowPresets={viewerPreferences.preferences.windowLevelPresets}
              modality={activeViewport?.series?.modality}
              mouseToolBindings={viewerPreferences.draft.mouseToolBindings}
              onMouseToolChange={(button, tool) => viewerPreferences.changeDraft(previous => ({
                ...previous, mouseToolBindings: { ...previous.mouseToolBindings, [button]: tool },
              }))}
              shiftMouseToolBindings={viewerPreferences.draft.shiftMouseToolBindings}
              onShiftMouseToolChange={(button, tool) => viewerPreferences.changeDraft(previous => ({
                ...previous, shiftMouseToolBindings: { ...previous.shiftMouseToolBindings, [button]: tool },
              }))}
              mouseBindingsDisabled={preferencesDisabled}
            />}
            <div className="viewer-settings-sections">
              {downloadableStudy && <DownloadButton study={downloadableStudy} currentSeries={activeSeries} />}
              {isMobileViewport && state.currentStudy && <section className="mobile-secondary-content">
                <h4>Datos del paciente</h4>
                <PatientInfo study={state.currentStudy} className="mobile-patient-info" includeClinicalDetails />
              </section>}
              {isMobileViewport && activeViewport?.instance && <section className="mobile-secondary-content mobile-image-details">
                <h4>Imagen activa</h4>
                <div className="mobile-technical-info">
                  <div><span>Tamaño:</span><strong>{activeViewport.instance.rows}×{activeViewport.instance.columns}</strong></div>
                  <div><span>Bits:</span><strong>{activeViewport.instance.bitsAllocated}</strong></div>
                  {activeViewport.instance.photometricInterpretation && <div><span>Fotometría:</span><strong>{activeViewport.instance.photometricInterpretation}</strong></div>}
                </div>
              </section>}
            </div>
          </div> },
          ...(canInspectDicomTags ? [{ id: 'dicom-tags' as const, label: 'DICOM Tags', content:
            isSettingsOpen && settingsTab === 'dicom-tags' && (dicomTagsTarget
              ? <DicomTagsPanel target={dicomTagsTarget} />
              : <p className="dicom-tags-message">Selecciona una imagen para ver sus tags DICOM.</p>)
          }] : []),
          ...(!shareAccess ? [{ id: 'hanging-protocols' as const, label: 'Hanging protocols', content:
            <HangingProtocolsPanel
              open={isSettingsOpen}
              canEdit={canEditProtocols}
              personalProtocols={personalProtocols}
              onProtocolsChanged={protocols => { appliedStudyRef.current = ''; setPersonalProtocols(protocols); }}
              onApply={handleProtocolApply}
              activeProtocolLabel={activeProtocol ? `${activeProtocol.modality} · ${state.layoutMode.toUpperCase()} · Etapa ${stageIndex + 1}/${protocolStages(activeProtocol).length}` : `Manual · ${state.layoutMode.toUpperCase()}`}
            />
          }] : []),
          { id: 'short-keys', label: 'Short keys', content:
            isSettingsOpen && settingsTab === 'short-keys' && <ShortcutSettingsPanel
              bindings={viewerPreferences.draft.shortcuts}
              onChange={shortcuts => viewerPreferences.changeDraft(previous => ({ ...previous, shortcuts }))}
              disabled={preferencesDisabled}
              canSavePresentationState={!shareAccess}
              annotationsEnabled={config.annotationsEnabled}
              mprEnabled={config.mprEnabled}
              presets={viewerPreferences.draft.windowLevelPresets}
            />
          },
          { id: 'window-presets', label: 'W/L Presets', content:
            isSettingsOpen && settingsTab === 'window-presets' && <WindowPresetSettingsPanel
              presets={viewerPreferences.draft.windowLevelPresets} shortcuts={viewerPreferences.draft.shortcuts}
              onChange={windowLevelPresets => viewerPreferences.changeDraft(previous => ({ ...previous, windowLevelPresets }))}
              disabled={preferencesDisabled} />
          },
        ]}
      />

      {state.isLoaded && isMobileToolsOpen && <div id="mobile-tools-menu" className="mobile-tools-menu">
        <AnnotationToolbar
          mobile
          activeTool={mouseToolBindings.primary}
          onToolChange={toolName => {
            handleToolChange(toolName);
            setIsMobileToolsOpen(false);
          }}
          onResetView={() => {
            resetCurrentView();
            setIsMobileToolsOpen(false);
          }}
          onInvertColors={() => {
            invertCurrentView();
            setIsMobileToolsOpen(false);
          }}
          undoShortcut={formatShortcutKeys(shortcutBindings.undo)}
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

      {auxiliaryDialog && <ViewerAuxiliaryDialog kind={auxiliaryDialog}
        studyUID={auxiliaryDialog === 'documents' ? activeStudy?.studyInstanceUID || studyInstanceUID : studyInstanceUID}
        onClose={() => setAuxiliaryDialog(null)} />}
      {seriesContext && <ViewerContextMenu position={seriesContext} onClose={closeContextMenu}
        label="Acciones de la serie"
        items={[
          { label: 'Descargar serie', disabled: !canDownloadStudy, onSelect: () => void downloadContextSeries() },
          { label: 'Ir a imágenes clave', disabled: !hasKeyImageTarget, onSelect: () => void goToKeyImage() },
        ]}
      />}
      {contextMenu && contextMenu.kind !== 'series' && <ViewerContextMenu radial position={contextMenu} onClose={closeContextMenu}
        label="Herramientas del clic izquierdo"
        items={[
          { label: 'Crear imagen clave', Icon: IconKeyImage, selected: mouseToolBindings.primary === 'KeyImage',
            disabled: contextMenu.kind !== 'image' || !canMarkViewport(contextMenu.viewport), onSelect: () => handleToolChange('KeyImage') },
          { label: 'Lupa', Icon: IconMagnify, selected: mouseToolBindings.primary === 'Magnify',
            disabled: contextMenu.kind === 'mpr', onSelect: () => handleToolChange('Magnify') },
          { label: 'W/L', Icon: IconWindowLevel, selected: mouseToolBindings.primary === 'WindowLevel',
            onSelect: () => handleToolChange('WindowLevel') },
          { label: 'Zoom', Icon: IconZoom, selected: mouseToolBindings.primary === 'Zoom', onSelect: () => handleToolChange('Zoom') },
          { label: 'ROI Círculo', Icon: IconCircle, selected: mouseToolBindings.primary === 'CircleROI',
            disabled: !config.annotationsEnabled, onSelect: () => handleToolChange('CircleROI') },
          { label: 'Medir', Icon: IconLength, selected: mouseToolBindings.primary === 'Length',
            disabled: !config.annotationsEnabled, onSelect: () => handleToolChange('Length') },
          { label: 'Link', Icon: IconLink, selected: mouseToolBindings.primary === 'Link',
            disabled: contextMenu.kind !== 'image' || !getLinkPartner(contextMenu.viewport), onSelect: () => handleToolChange('Link') },
          { label: 'Pan', Icon: IconPan, selected: mouseToolBindings.primary === 'Pan', onSelect: () => handleToolChange('Pan') },
        ]}
      />}
    </div>
  );
}
