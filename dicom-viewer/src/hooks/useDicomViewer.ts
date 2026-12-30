import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Types as CornerstoneToolsTypes } from '@cornerstonejs/tools';
import type { ClinicalViewportState, DicomInstance, DicomSeries, DicomStudy, ViewerLayoutMode, ViewerState } from '../types/dicom';
import type { HangingAssignment, HangingLayout } from '../types/hangingProtocol';
import type { ClinicalMouseTool, ConfigurableMouseButton, MouseToolBindings, PrimaryTool, ViewerMouseBindings } from '../types/tools';
import {
  DEFAULT_MOUSE_TOOL_BINDINGS, DEFAULT_SHIFT_MOUSE_TOOL_BINDINGS,
} from '../types/tools';
import { getDicomRequestHeaders, isShareAccess } from '../services/auth';
import {
  applyMouseToolBindings, clearClinicalMeasurements, configureDicomLoader, cornerstoneTools, createRenderingEngine,
  createToolGroup, Enums, eventTarget, initializeCornerstone, isImageCached, loadImageToCache,
  purgeMemoryCache, redoClinicalAction, registerTools, setupToolGroup, undoClinicalAction,
} from '../services/cornerstone';
import { resetViewportCamera } from '../services/viewportActions';
import { expandMultiframeInstances, getDicomFrameImageId } from '../services/dicomFrames';
import { dicomWebService, mergeDefinedDicomMetadata } from '../services/dicomWeb';
import { getUsLosslessImageId } from '../services/usLosslessImageLoader';
import {
  buildPresentationStateDataset, isPresentationStateForInstance, presentationGraphicForAnnotation,
  presentationGraphicKey, restorePresentationGraphic, serializePresentationState,
} from '../services/presentationState';
import type { PresentationGraphic, PresentationState } from '../types/presentationState';
import { deleteOwnedPresentationState, updateOwnedPresentationState } from '../services/presentationStateApi';
import { isPresentationStateShareEnabled } from '../services/runtimeConfig';
import { isClinicalImageModality, isSupportedVisualInstance, resolveViewerModality } from '../services/viewerModality';
import { ViewportWindowLevel } from '../services/viewportWindowLevel';
import { useInstanceProgress } from './useInstanceProgress';
import { instanceProgressKey } from '../services/instanceProgress';
import { SeriesPreloader } from '../services/seriesPreloader';
import type { WindowLevel } from '../types/dicom';
import {
  createViewportLink, getLinkedImageIndex, reconcileViewportLinks, seriesLinkKey, viewportLinkKey,
  type ViewportLink,
} from '../services/viewportLinks';

const STACK_NEW_IMAGE = 'CORNERSTONE_STACK_NEW_IMAGE';
const VOI_MODIFIED = Enums.Events.VOI_MODIFIED;
const STACK_VIEWPORT_SCROLL = Enums.Events.STACK_VIEWPORT_SCROLL;
const RENDERING_ENGINE_ID = 'clinicalRenderingEngine';
const TOOL_GROUP_ID = 'clinicalToolGroup';
const defaultWindowLevel = { windowWidth: 4096, windowCenter: 2048 };
const MEASUREMENT_TOOL_NAMES = new Set([
  'Length', 'ArrowAnnotate', 'CircleROI', 'EllipticalROI', 'Angle', 'Probe',
  'Bidirectional', 'RectangleROI', 'SplineROI', 'PlanarFreehandROI',
]);

const MEASUREMENT_TOOL_LABELS: Record<string, string> = {
  Length: 'Distancia', ArrowAnnotate: 'Flecha', CircleROI: 'ROI circular',
  EllipticalROI: 'ROI elíptica', Angle: 'Ángulo', Probe: 'Sonda',
  Bidirectional: 'Bidireccional', RectangleROI: 'Rectángulo',
  SplineROI: 'Polígono', PlanarFreehandROI: 'ROI a mano alzada',
};

const MEASUREMENT_TOOL_COLORS: Record<string, string> = {
  Length: '#42a5f5', ArrowAnnotate: '#ef5350', CircleROI: '#66bb6a',
  EllipticalROI: '#8bc34a', Angle: '#ffa726', Probe: '#29b6f6',
  Bidirectional: '#ab47bc', RectangleROI: '#26a69a',
  SplineROI: '#26c6da', PlanarFreehandROI: '#90a4ae',
};

export interface ViewerMeasurement {
  annotationUID: string;
  toolName: string;
  label: string;
  value: string;
  color: string;
  viewportId?: string;
  imageIndex: number;
  studyInstanceUID?: string;
  seriesInstanceUID?: string;
  sopInstanceUID?: string;
  frameNumber?: number;
  selected: boolean;
  presentationStatus: 'saved' | 'modified' | 'unsaved';
}

interface SavedMeasurement {
  graphic: PresentationGraphic;
  geometryKey: string;
}

interface AppliedPresentation {
  uid: string;
  viewportId: string;
  imageId: string;
  measurements: Map<string, SavedMeasurement>;
  unrenderedGraphics: PresentationGraphic[];
}

function getAnnotationToolName(annotation: any): string {
  return annotation?.toolName || annotation?.metadata?.toolName || annotation?.data?.toolName || '';
}

function annotationGeometrySnapshot(annotation: CornerstoneToolsTypes.EventTypes.AnnotationCompletedEventType['detail']['annotation']): string {
  const contour = annotation.data.contour;
  return JSON.stringify(contour ? [contour.closed, contour.polyline] : annotation.data.handles?.points);
}

function formatMeasurementValue(annotation: any): string {
  const stats = Object.values(annotation?.data?.cachedStats || {})[0] as Record<string, unknown> | undefined;
  if (!stats) return 'Sin valor';
  if (typeof stats.length === 'number') return `${stats.length.toFixed(1)} mm`;
  if (typeof stats.area === 'number') return `${stats.area.toFixed(1)} mm²`;
  if (typeof stats.angle === 'number') return `${stats.angle.toFixed(1)}°`;
  if (typeof stats.width === 'number' && typeof stats.height === 'number') {
    return `${stats.width.toFixed(1)} × ${stats.height.toFixed(1)} mm`;
  }
  if (typeof stats.mean === 'number') return `Media: ${stats.mean.toFixed(1)}`;
  return 'Sin valor';
}

const initialState: ViewerState = {
  viewMode: 'viewer', layoutMode: '1x1', isLoaded: false, isLoading: false, error: null,
  currentStudy: null, currentSeries: null, currentInstance: null,
  windowLevel: defaultWindowLevel, imageIndex: 0,
  activeViewportId: 'clinicalViewport-0', viewports: [],
};

function chooseWindowLevel(instance: DicomInstance) {
  if (Number.isFinite(instance.windowWidth) && Number.isFinite(instance.windowCenter)) {
    return { windowWidth: Number(instance.windowWidth), windowCenter: Number(instance.windowCenter) };
  }
  const maxValue = Math.pow(2, instance.bitsStored || instance.bitsAllocated || 12) - 1;
  return { windowWidth: maxValue, windowCenter: maxValue / 2 };
}

function shouldUseSpecialUsLoader(instance: DicomInstance): boolean {
  const photometric = instance.photometricInterpretation?.toUpperCase();
  return (instance.numberOfFrames || 1) === 1 &&
    Boolean(instance.pixelSpacing?.length === 2 && instance.pixelSpacing.every(value => value > 0)) &&
    instance.samplesPerPixel === 3 && (photometric === 'RGB' || photometric === 'YBR_FULL');
}

interface LoadedSeries { series: DicomSeries; instances: DicomInstance[]; imageIds: string[] }
interface ViewportStack extends LoadedSeries { imageIndex: number; ready: boolean }
interface StudySeriesRequests {
  studyUID: string;
  controller: AbortController;
  series: Map<string, Promise<LoadedSeries>>;
  preloadStarted: boolean;
}

export function useDicomViewer(studyInstanceUID: string) {
  const { tracker: progressTracker, instanceProgress } = useInstanceProgress();
  const [state, setState] = useState<ViewerState>(initialState);
  const [instanceStudyNotes, setInstanceStudyNotes] = useState<Record<string, string>>({});
  const [mouseToolBindings, setMouseToolBindings] = useState<ViewerMouseBindings>(DEFAULT_MOUSE_TOOL_BINDINGS);
  const [shiftMouseToolBindings, setShiftMouseToolBindings] = useState<MouseToolBindings>(DEFAULT_SHIFT_MOUSE_TOOL_BINDINGS);
  const [measurements, setMeasurements] = useState<ViewerMeasurement[]>([]);
  const [completedMeasurementUID, setCompletedMeasurementUID] = useState<string | null>(null);
  const [presentationStates, setPresentationStates] = useState<PresentationState[]>([]);
  const [activePresentationStateUID, setActivePresentationStateUID] = useState<string | null>(null);
  const [isSavingPresentationState, setIsSavingPresentationState] = useState(false);
  const [referenceLinesEnabled, setReferenceLinesEnabledState] = useState(false);
  const [viewportLinks, setViewportLinks] = useState<ViewportLink[]>([]);
  const [cornerstoneReady, setCornerstoneReady] = useState(false);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const renderingEngineRef = useRef<any>(null);
  const toolGroupRef = useRef<any>(null);
  const viewportElementsRef = useRef(new Map<string, HTMLDivElement>());
  const stacksRef = useRef(new Map<string, ViewportStack>());
  const seriesRequestsRef = useRef(new Map<string, symbol>());
  const studySeriesRef = useRef<StudySeriesRequests | null>(null);
  const viewportLinksRef = useRef<ViewportLink[]>([]);
  const disabledViewportLinksRef = useRef(new Set<string>());
  const linkedSeriesSignatureRef = useRef('');
  const viewportWindowLevelsRef = useRef(new Map<string, ViewportWindowLevel>());
  const [seriesPreloader] = useState(() => new SeriesPreloader(loadImageToCache, isImageCached));
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const resizeFrameRef = useRef<number | null>(null);
  const layoutRequestRef = useRef(0);
  const mouseToolBindingsRef = useRef(mouseToolBindings);
  const shiftMouseToolBindingsRef = useRef(shiftMouseToolBindings);
  const referenceLinesEnabledRef = useRef(false);
  const referenceLinesSourceViewportRef = useRef<string | null>(null);
  const appliedPresentationRef = useRef<AppliedPresentation | null>(null);
  const savingPresentationRef = useRef(false);
  const activeViewportIdRef = useRef(state.activeViewportId);
  useEffect(() => { activeViewportIdRef.current = state.activeViewportId; }, [state.activeViewportId]);

  const publishViewportLinks = useCallback((links: ViewportLink[]) => {
    const previous = viewportLinksRef.current;
    if (previous.length === links.length && previous.every((link, index) =>
      viewportLinkKey(link) === viewportLinkKey(links[index]) && link.automatic === links[index].automatic)) return;
    viewportLinksRef.current = links;
    setViewportLinks(links);
  }, []);

  useEffect(() => {
    const signature = state.viewports.map(viewport =>
      `${viewport.id}:${viewport.isLoaded}:${viewport.series ? seriesLinkKey(viewport.series) : ''}`).join('|');
    // Reevaluate defaults when series/layout change, never as a side effect of
    // scrolling after the user has explicitly unlinked a pair.
    if (signature === linkedSeriesSignatureRef.current) return;
    linkedSeriesSignatureRef.current = signature;
    publishViewportLinks(reconcileViewportLinks(state.viewports, viewportLinksRef.current, disabledViewportLinksRef.current));
  }, [publishViewportLinks, state.viewports]);

  const toggleViewportLink = useCallback((leftId: string, rightId: string) => {
    const left = state.viewports.find(viewport => viewport.id === leftId && viewport.isLoaded);
    const right = state.viewports.find(viewport => viewport.id === rightId && viewport.isLoaded);
    if (!left?.series || !right?.series || leftId === rightId) return;
    const affected = viewportLinksRef.current.filter(link =>
      [link.leftId, link.rightId].some(id => id === leftId || id === rightId));
    const existing = affected.find(link => [link.leftId, link.rightId].includes(leftId) && [link.leftId, link.rightId].includes(rightId));
    affected.forEach(link => disabledViewportLinksRef.current.add(viewportLinkKey(link)));
    const links = viewportLinksRef.current.filter(link => !affected.includes(link));
    if (!existing) {
      const link = createViewportLink(left, right, false);
      disabledViewportLinksRef.current.delete(viewportLinkKey(link));
      links.push(link);
    }
    publishViewportLinks(links);
  }, [publishViewportLinks, state.viewports]);

  const updateWindowLevelState = useCallback((viewportId: string, windowLevel: WindowLevel) => {
    setState(previous => ({ ...previous,
      ...(previous.activeViewportId === viewportId ? { windowLevel } : {}),
      viewports: previous.viewports.map(item => item.id === viewportId ? { ...item, windowLevel } : item),
    }));
  }, []);

  const applyWindowLevel = useCallback((viewportId: string, windowLevel: WindowLevel, manual = false) => {
    const viewport = renderingEngineRef.current?.getViewport(viewportId);
    if (viewport) viewportWindowLevelsRef.current.get(viewportId)?.apply(viewport, windowLevel, manual);
  }, []);

  const handleVoiModified = useCallback((event: Event) => {
    const detail = (event as CustomEvent).detail;
    viewportWindowLevelsRef.current.get(detail?.viewportId)?.handleVoiModified(detail?.range);
  }, []);

  const refreshMeasurements = useCallback(() => {
    const stacks = Array.from(stacksRef.current.entries());
    const presentation = appliedPresentationRef.current;
    const viewport = presentation && renderingEngineRef.current?.getViewport(presentation.viewportId);
    const nextMeasurements = cornerstoneTools.annotation.state
      .getAllAnnotations()
      .map((annotation: any): ViewerMeasurement | null => {
        const toolName = getAnnotationToolName(annotation);
        if (!annotation?.annotationUID || !MEASUREMENT_TOOL_NAMES.has(toolName)) return null;

        const referencedImageId = annotation.metadata?.referencedImageId || annotation.data?.referencedImageId;
        const stackEntry = stacks.find(([, stack]) =>
          typeof referencedImageId === 'string' && stack.imageIds.includes(referencedImageId)
        );
        const viewportId = annotation.metadata?.viewportId || stackEntry?.[0];
        const imageIndex = stackEntry && typeof referencedImageId === 'string'
          ? stackEntry[1].imageIds.indexOf(referencedImageId)
          : -1;
        const instance = stackEntry?.[1].instances[imageIndex];

        const saved = presentation?.measurements.get(annotation.annotationUID);
        const graphic = saved && viewport && presentationGraphicForAnnotation(annotation, viewport);
        const presentationStatus = !saved ? 'unsaved'
          : graphic && presentationGraphicKey(graphic) === saved.geometryKey ? 'saved' : 'modified';

        return {
          presentationStatus,
          annotationUID: annotation.annotationUID,
          toolName,
          label: MEASUREMENT_TOOL_LABELS[toolName] || toolName || 'Medición',
          value: formatMeasurementValue(annotation),
          color: annotation.data?.color || annotation.metadata?.color || MEASUREMENT_TOOL_COLORS[toolName] || '#90a4ae',
          viewportId,
          imageIndex,
          studyInstanceUID: stackEntry?.[1].series.studyInstanceUID,
          seriesInstanceUID: stackEntry?.[1].series.seriesInstanceUID,
          sopInstanceUID: instance?.sopInstanceUID,
          frameNumber: instance?.frameNumber,
          selected: cornerstoneTools.annotation.selection.isAnnotationSelected(annotation.annotationUID),
        };
      })
      .filter((measurement): measurement is ViewerMeasurement => measurement !== null);

    setMeasurements(nextMeasurements);
  }, []);

  const clearPresentationAnnotations = useCallback(() => {
    const previous = appliedPresentationRef.current;
    appliedPresentationRef.current = null;
    previous?.measurements.forEach((_, annotationUID) => {
      cornerstoneTools.annotation.state.removeAnnotation(annotationUID);
    });
    setActivePresentationStateUID(null);
  }, []);

  const applyPresentationState = useCallback((presentationState: PresentationState | null, viewportId = state.activeViewportId) => {
    const viewport = renderingEngineRef.current?.getViewport(viewportId);
    const element = viewportElementsRef.current.get(viewportId);
    const stack = stacksRef.current.get(viewportId);
    const imageId = viewport?.getCurrentImageId?.();
    if (!viewport || !element || !stack || !imageId) return;
    const instance = stack.instances[stack.imageIds.indexOf(imageId)];
    if (!instance || (presentationState && !isPresentationStateForInstance(presentationState, instance))) return;
    clearPresentationAnnotations();

    if (!presentationState) {
      viewport.setProperties({ invert: false });
      applyWindowLevel(viewportId, chooseWindowLevel(instance));
      viewport.render();
      refreshMeasurements();
      return;
    }
    if (Number.isFinite(presentationState.windowWidth) && Number.isFinite(presentationState.windowCenter)) {
      applyWindowLevel(viewportId, {
        windowWidth: presentationState.windowWidth!, windowCenter: presentationState.windowCenter!,
      });
    }
    viewport.setProperties({ invert: presentationState.presentationLUTShape === 'INVERSE' });
    const applied: AppliedPresentation = { uid: presentationState.sopInstanceUID, viewportId, imageId, measurements: new Map(), unrenderedGraphics: [] };
    appliedPresentationRef.current = applied;
    for (const [index, graphic] of presentationState.graphics.entries()) {
      const annotationUID = `presentation-${presentationState.sopInstanceUID}-${index}`;
      try {
        const annotation = restorePresentationGraphic(graphic, viewport, instance, annotationUID);
        const geometry = annotation && presentationGraphicForAnnotation(annotation, viewport);
        if (annotation && geometry) {
          cornerstoneTools.annotation.state.addAnnotation(annotation, element);
          applied.measurements.set(annotationUID, { graphic, geometryKey: presentationGraphicKey(geometry) });
          cornerstoneTools.annotation.locking.setAnnotationLocked(annotationUID, !presentationState.canUpdate);
          continue;
        }
      } catch {
        // Keep graphics the viewer cannot render when the user revises the PR.
      }
      applied.unrenderedGraphics.push(graphic);
    }
    setActivePresentationStateUID(applied.uid);
    viewport.render();
    refreshMeasurements();
  }, [applyWindowLevel, clearPresentationAnnotations, refreshMeasurements, state.activeViewportId]);

  const savePresentationState = useCallback(async (previous?: PresentationState): Promise<void> => {
    if (savingPresentationRef.current) return;
    const active = state.viewports.find(item => item.id === state.activeViewportId);
    const scope = studySeriesRef.current;
    if (!scope || !state.currentStudy || !active?.instance) throw new Error('No hay una imagen activa para guardar.');
    const viewport = renderingEngineRef.current?.getViewport(active.id);
    const imageId = viewport?.getCurrentImageId?.();
    const stack = stacksRef.current.get(active.id);
    if (!viewport || !imageId || stack?.imageIds[active.imageIndex] !== imageId) {
      throw new Error('Espere a que termine de cargar la imagen activa.');
    }
    const source = appliedPresentationRef.current;
    if (previous && (!previous.canUpdate || source?.uid !== previous.sopInstanceUID ||
      source.viewportId !== active.id || source.imageId !== imageId || !isPresentationStateForInstance(previous, active.instance))) {
      throw new Error('Seleccione un PR propio en la imagen activa para actualizarlo.');
    }

    const captured = new Map<string, SavedMeasurement & { snapshot: string }>();
    const seen = new Set<string>();
    const duplicates = new Map<string, string>();
    const unrenderedGraphics = source?.imageId === imageId ? source.unrenderedGraphics : [];
    for (const annotation of cornerstoneTools.annotation.state.getAllAnnotations()) {
      const annotationUID = annotation.annotationUID;
      if (!annotationUID || !MEASUREMENT_TOOL_NAMES.has(getAnnotationToolName(annotation)) ||
        annotation.metadata?.referencedImageId !== imageId) continue;
      const geometry = presentationGraphicForAnnotation(annotation, viewport);
      if (!geometry) continue;
      const key = presentationGraphicKey(geometry);
      const saved = source?.measurements.get(annotationUID);
      const graphic = saved?.geometryKey === key ? saved.graphic : geometry;
      const graphicKey = presentationGraphicKey(graphic);
      const snapshot = annotationGeometrySnapshot(annotation);
      if (seen.has(graphicKey)) {
        duplicates.set(annotationUID, snapshot);
        continue;
      }
      seen.add(graphicKey);
      captured.set(annotationUID, { graphic, geometryKey: key, snapshot });
    }
    const { dataset, state: created } = buildPresentationStateDataset(
      { ...state.currentStudy, studyInstanceUID: active.series?.studyInstanceUID || state.currentStudy.studyInstanceUID },
      active.instance, active.windowLevel, Boolean(viewport.getProperties?.().invert),
      [...Array.from(captured.values(), entry => entry.graphic), ...unrenderedGraphics], active.series?.seriesInstanceUID
    );

    savingPresentationRef.current = true;
    setIsSavingPresentationState(true);
    try {
      const blob = serializePresentationState(dataset);
      const ownership = previous
        ? await updateOwnedPresentationState(created.studyInstanceUID, previous.sopInstanceUID, blob)
        : await dicomWebService.storePresentationState(created.studyInstanceUID, blob);
      if (studySeriesRef.current !== scope) return;
      created.authorName = ownership.authorName;
      created.canDelete = ownership.canDelete;
      created.canUpdate = ownership.canUpdate;

      const sameImage = activeViewportIdRef.current === active.id &&
        renderingEngineRef.current?.getViewport(active.id) === viewport && viewport.getCurrentImageId?.() === imageId &&
        appliedPresentationRef.current === source;
      if (sameImage) {
        // The saved annotations are already on the canvas. Keep their UIDs and mark their saved geometry.
        appliedPresentationRef.current = { uid: created.sopInstanceUID, viewportId: active.id, imageId, measurements: captured, unrenderedGraphics };
        captured.forEach((_, annotationUID) => {
          if (cornerstoneTools.annotation.state.getAnnotation(annotationUID)) {
            cornerstoneTools.annotation.locking.setAnnotationLocked(annotationUID, false);
          }
        });
        setActivePresentationStateUID(created.sopInstanceUID);
      }
      const removeIfUnchanged = (annotationUID: string, snapshot: string) => {
        const annotation = cornerstoneTools.annotation.state.getAnnotation(annotationUID);
        if (annotation?.metadata?.referencedImageId === imageId && annotationGeometrySnapshot(annotation) === snapshot) {
          cornerstoneTools.annotation.state.removeAnnotation(annotationUID);
        }
      };
      duplicates.forEach((key, annotationUID) => removeIfUnchanged(annotationUID, key));
      if (!sameImage) captured.forEach(({ snapshot }, annotationUID) => removeIfUnchanged(annotationUID, snapshot));

      setPresentationStates(items => [created, ...items.filter(item => item.sopInstanceUID !== previous?.sopInstanceUID)]);
      refreshMeasurements();
      renderingEngineRef.current?.render();
    } finally {
      savingPresentationRef.current = false;
      setIsSavingPresentationState(false);
    }
  }, [refreshMeasurements, state.activeViewportId, state.currentStudy, state.viewports]);

  const deletePresentationState = useCallback(async (presentation: PresentationState) => {
    const scope = studySeriesRef.current;
    await deleteOwnedPresentationState(presentation.studyInstanceUID, presentation.sopInstanceUID);
    if (studySeriesRef.current !== scope) return;
    if (appliedPresentationRef.current?.uid === presentation.sopInstanceUID) clearPresentationAnnotations();
    setPresentationStates(previous => previous.filter(item => item.sopInstanceUID !== presentation.sopInstanceUID));
    refreshMeasurements();
    renderingEngineRef.current?.render();
  }, [clearPresentationAnnotations, refreshMeasurements]);

  const refreshReferenceLines = useCallback((sourceViewportId?: string) => {
    const toolGroup = toolGroupRef.current;
    const sourceId = sourceViewportId || referenceLinesSourceViewportRef.current;
    if (!toolGroup || !sourceId || !referenceLinesEnabledRef.current) return;
    toolGroup.setToolConfiguration(cornerstoneTools.ReferenceLinesTool.toolName, {
      sourceViewportId: sourceId,
      enforceSameFrameOfReference: true,
      showFullDimension: true,
    });
  }, []);

  const clearViewerAnnotations = useCallback(() => {
    const referenceLinesTool = toolGroupRef.current?.getToolInstance?.(cornerstoneTools.ReferenceLinesTool.toolName);
    const annotationUID = referenceLinesTool?.editData?.annotation?.annotationUID;
    if (annotationUID) cornerstoneTools.annotation.state.removeAnnotation(annotationUID);
    if (referenceLinesTool) referenceLinesTool.editData = null;
    clearClinicalMeasurements();
    clearPresentationAnnotations();
    setMeasurements([]);
    setCompletedMeasurementUID(null);
  }, [clearPresentationAnnotations]);

  const scheduleRenderingEngineResize = useCallback(() => {
    if (resizeFrameRef.current !== null) window.cancelAnimationFrame(resizeFrameRef.current);
    resizeFrameRef.current = window.requestAnimationFrame(() => {
      resizeFrameRef.current = null;
      renderingEngineRef.current?.resize();
    });
  }, []);

  const registerViewportElement = useCallback((viewportId: string, element: HTMLDivElement | null) => {
    if (element) viewportElementsRef.current.set(viewportId, element);
    else viewportElementsRef.current.delete(viewportId);
  }, []);

  const prioritizeSeriesPreload = useCallback((viewportId: string, currentIndex: number) => {
    seriesPreloader.prioritize(viewportId, currentIndex);
  }, [seriesPreloader]);

  const syncLinkedScroll = useCallback((viewportId: string, imageIndex: number) => {
    const source = stacksRef.current.get(viewportId);
    if (!source?.ready) return;
    const delta = imageIndex - source.imageIndex;
    source.imageIndex = imageIndex;
    const link = viewportLinksRef.current.find(item => item.leftId === viewportId || item.rightId === viewportId);
    if (!link) return;
    const fromLeft = link.leftId === viewportId;
    const targetId = fromLeft ? link.rightId : link.leftId;
    const target = stacksRef.current.get(targetId);
    if (!target?.ready || seriesLinkKey(source.series) !== (fromLeft ? link.leftSeriesKey : link.rightSeriesKey) ||
        seriesLinkKey(target.series) !== (fromLeft ? link.rightSeriesKey : link.leftSeriesKey)) return;
    const viewport = renderingEngineRef.current?.getViewport(targetId);
    if (!viewport) return;
    const targetIndex = getLinkedImageIndex(source.series, imageIndex, target.series, target.imageIndex + delta);
    target.imageIndex = targetIndex;
    // setImageIdIndex does not emit STACK_VIEWPORT_SCROLL, preventing feedback loops.
    void viewport.setImageIdIndex(targetIndex).catch((error: unknown) => {
      setState(previous => ({ ...previous, error: error instanceof Error ? error.message : 'No se pudo sincronizar el viewport enlazado.' }));
    });
  }, []);

  const handleViewportScroll = useCallback((event: Event) => {
    const index = (event as CustomEvent).detail?.newImageIdIndex;
    const viewportId = (event.currentTarget as HTMLElement).id;
    if (Number.isInteger(index)) syncLinkedScroll(viewportId, index);
  }, [syncLinkedScroll]);

  const handleStackNewImage = useCallback((event: Event) => {
    const detail = (event as CustomEvent).detail;
    const viewportId = String(detail?.viewportId || '');
    if (!stacksRef.current.has(viewportId)) return;
    const imageIndex = Number(detail.imageIdIndex) || 0;
    const instance = stacksRef.current.get(viewportId)?.instances[imageIndex] || null;
    const windowLevel = viewportWindowLevelsRef.current.get(viewportId);
    // CPU rendering replaces its image properties after STACK_NEW_IMAGE;
    // restore after that synchronous work, before the next browser paint.
    if (windowLevel) queueMicrotask(() => {
      if (viewportWindowLevelsRef.current.get(viewportId) !== windowLevel) return;
      const viewport = renderingEngineRef.current?.getViewport(viewportId);
      if (viewport) windowLevel.restore(viewport);
    });
    setState(previous => {
      const viewports = previous.viewports.map(viewport => viewport.id === viewportId ? { ...viewport, imageIndex, instance } : viewport);
      return previous.activeViewportId === viewportId
        ? { ...previous, viewports, imageIndex, currentInstance: instance }
        : { ...previous, viewports };
    });
    prioritizeSeriesPreload(viewportId, imageIndex);
    if (referenceLinesEnabledRef.current && referenceLinesSourceViewportRef.current === viewportId) {
      refreshReferenceLines(viewportId);
    }
  }, [prioritizeSeriesPreload, refreshReferenceLines]);

  const handleImageRendered = useCallback((event: Event) => {
    const viewportId = (event as CustomEvent).detail?.viewportId;
    const viewport = renderingEngineRef.current?.getViewport(viewportId);
    // Read the image actually rendered, never the requested scroll index.
    const imageId = viewport?.getCornerstoneImage?.()?.imageId;
    if (imageId) progressTracker.markViewed(imageId);
  }, [progressTracker]);

  useEffect(() => {
    let disposed = false;
    const viewportElements = viewportElementsRef.current;
    const viewportWindowLevels = viewportWindowLevelsRef.current;
    const seriesRequests = seriesRequestsRef.current;
    void (async () => {
      try {
        await initializeCornerstone();
        registerTools();
        configureDicomLoader(await getDicomRequestHeaders('application/dicom'));
        if (!disposed) setCornerstoneReady(true);
      } catch (error) {
        if (!disposed) setState(previous => ({ ...previous, error: error instanceof Error ? error.message : 'No se pudo inicializar Cornerstone.' }));
      }
    })();
    return () => {
      disposed = true;
      seriesPreloader.clear();
      seriesRequests.clear();
      if (resizeFrameRef.current !== null) window.cancelAnimationFrame(resizeFrameRef.current);
      resizeObserverRef.current?.disconnect();
      for (const element of viewportElements.values()) {
        element.removeEventListener(STACK_NEW_IMAGE, handleStackNewImage);
        element.removeEventListener(Enums.Events.IMAGE_RENDERED, handleImageRendered);
        element.removeEventListener(VOI_MODIFIED, handleVoiModified);
        element.removeEventListener(STACK_VIEWPORT_SCROLL, handleViewportScroll);
      }
      viewportWindowLevels.clear();
      clearViewerAnnotations();
      clearPresentationAnnotations();
      cornerstoneTools.ToolGroupManager.destroyToolGroup(TOOL_GROUP_ID);
      renderingEngineRef.current?.destroy();
      purgeMemoryCache();
    };
  }, [clearPresentationAnnotations, clearViewerAnnotations, handleStackNewImage, handleImageRendered, handleVoiModified, handleViewportScroll, seriesPreloader]);

  useEffect(() => {
    if (!cornerstoneReady) return;
    const visualViewport = window.visualViewport;
    window.addEventListener('resize', scheduleRenderingEngineResize);
    window.addEventListener('orientationchange', scheduleRenderingEngineResize);
    visualViewport?.addEventListener('resize', scheduleRenderingEngineResize);
    return () => {
      window.removeEventListener('resize', scheduleRenderingEngineResize);
      window.removeEventListener('orientationchange', scheduleRenderingEngineResize);
      visualViewport?.removeEventListener('resize', scheduleRenderingEngineResize);
    };
  }, [cornerstoneReady, scheduleRenderingEngineResize]);

  useEffect(() => {
    if (!cornerstoneReady) return undefined;
    const completedEvent = cornerstoneTools.Enums.Events.ANNOTATION_COMPLETED;
    const handleCompleted = (event: Event) => {
      const annotation = (event as CornerstoneToolsTypes.EventTypes.AnnotationCompletedEventType).detail?.annotation;
      const annotationUID = annotation?.annotationUID;
      if (annotationUID && MEASUREMENT_TOOL_NAMES.has(getAnnotationToolName(annotation)) &&
        cornerstoneTools.annotation.state.getAnnotation(annotationUID)) {
        setCompletedMeasurementUID(annotationUID);
      }
      refreshMeasurements();
    };
    const refresh = () => refreshMeasurements();
    const events = [
      cornerstoneTools.Enums.Events.ANNOTATION_MODIFIED,
      cornerstoneTools.Enums.Events.ANNOTATION_REMOVED,
      cornerstoneTools.Enums.Events.ANNOTATION_SELECTION_CHANGE,
    ];
    eventTarget.addEventListener(completedEvent, handleCompleted);
    events.forEach(eventName => eventTarget.addEventListener(eventName, refresh));
    refresh();
    return () => {
      eventTarget.removeEventListener(completedEvent, handleCompleted);
      events.forEach(eventName => eventTarget.removeEventListener(eventName, refresh));
    };
  }, [cornerstoneReady, refreshMeasurements]);

  const fetchSeries = useCallback(async (studyUID: string, series: DicomSeries): Promise<LoadedSeries> => {
    const scope = studySeriesRef.current;
    if (!scope) throw new Error('No hay un estudio activo.');
    const key = instanceProgressKey(studyUID, series.seriesInstanceUID);
    const existing = scope.series.get(key);
    if (existing) return existing;

    const signal = scope.controller.signal;
    const request = (async () => {
      const qidoInstances = await dicomWebService.getSeriesInstances(studyUID, series.seriesInstanceUID, signal);
      const metadata = await dicomWebService.getSeriesMetadata(studyUID, series.seriesInstanceUID, signal).catch(() => []);
      signal.throwIfAborted();
      const metadataBySop = new Map(metadata.filter(entry => entry.sopInstanceUID).map(entry => [entry.sopInstanceUID!, entry]));
      const instances = qidoInstances.filter(isSupportedVisualInstance)
        .map(instance => mergeDefinedDicomMetadata(instance, metadataBySop.get(instance.sopInstanceUID)))
        .filter(isSupportedVisualInstance)
        .sort((left, right) => (left.instanceNumber || 0) - (right.instanceNumber || 0));
      if (!instances.length) throw new Error('La serie no contiene imágenes compatibles.');
      const comments = instances.find(instance => instance.additionalPatientHistory)?.additionalPatientHistory;
      if (comments) {
        setInstanceStudyNotes(previous => previous[studyUID] ? previous : { ...previous, [studyUID]: comments });
      }
      const displayInstances = expandMultiframeInstances(instances);
      const modality = resolveViewerModality(series.modality, instances[0]?.modality);
      const imageIds = displayInstances.map(instance => {
        const wadoUri = dicomWebService.getInstanceWadoUriUrl(studyUID, series.seriesInstanceUID, instance.sopInstanceUID);
        if (modality === 'us' && shouldUseSpecialUsLoader(instance)) return getUsLosslessImageId(wadoUri);
        if ((instance.numberOfFrames || 1) > 1) return getDicomFrameImageId(wadoUri, instance);
        return `wadouri:${wadoUri}`;
      });
      progressTracker.register(studyUID, series.seriesInstanceUID, displayInstances, imageIds, isImageCached);
      return { series: { ...series, studyInstanceUID: studyUID, instances: displayInstances }, instances: displayInstances, imageIds };
    })().catch(error => {
      scope.series.delete(key);
      throw error;
    });
    scope.series.set(key, request);
    return request;
  }, [progressTracker]);

  const getSeriesWithInstances = useCallback(async (studyUID: string, series: DicomSeries) => {
    const loaded = await fetchSeries(studyUID, series);
    return loaded.series;
  }, [fetchSeries]);

  const addPresentationStates = useCallback((items: PresentationState[]) => {
    setPresentationStates(previous => [...previous, ...items.filter(item =>
      !previous.some(existing => existing.sopInstanceUID === item.sopInstanceUID))]);
  }, []);

  const getDisplayedViewportInstance = useCallback((viewportId: string) => {
    const stack = stacksRef.current.get(viewportId);
    const viewport = renderingEngineRef.current?.getViewport(viewportId);
    if (!stack?.ready || !viewport) return;
    const imageId = viewport.getCornerstoneImage?.()?.imageId;
    return stack.instances[stack.imageIds.indexOf(imageId)];
  }, []);

  const preloadStudy = useCallback(async (study: DicomStudy) => {
    const scope = studySeriesRef.current;
    if (!scope || scope.studyUID !== study.studyInstanceUID || scope.preloadStarted) return;
    scope.preloadStarted = true;
    for (const series of study.series) {
      if (scope.controller.signal.aborted) return;
      const loaded = await fetchSeries(study.studyInstanceUID, series).catch(() => null);
      if (loaded && !scope.controller.signal.aborted) {
        seriesPreloader.preloadSeries(series.seriesInstanceUID, loaded.imageIds);
      }
    }
  }, [fetchSeries, seriesPreloader]);

  const loadIntoViewport = useCallback(async (
    viewportId: string,
    studyUID: string,
    series: DicomSeries,
    requestId?: number,
    initialImageIndex = 0,
  ) => {
    const engine = renderingEngineRef.current;
    if (!engine) throw new Error('El motor de visualización no está disponible.');
    const seriesRequest = Symbol();
    seriesRequestsRef.current.set(viewportId, seriesRequest);
    seriesPreloader.remove(viewportId);
    const loaded = await fetchSeries(studyUID, series);
    if (seriesRequestsRef.current.get(viewportId) !== seriesRequest || engine !== renderingEngineRef.current) return false;
    if (requestId !== undefined && requestId !== layoutRequestRef.current) return false;
    const imageIndex = Math.max(0, Math.min(initialImageIndex, loaded.instances.length - 1));
    const instance = loaded.instances[imageIndex];
    const stack: ViewportStack = { ...loaded, imageIndex, ready: false };
    stacksRef.current.set(viewportId, stack);
    const viewport = engine.getViewport(viewportId);
    const windowLevel = chooseWindowLevel(instance);
    viewportWindowLevelsRef.current.delete(viewportId);
    await viewport.setStack(loaded.imageIds, imageIndex);
    if (seriesRequestsRef.current.get(viewportId) !== seriesRequest || engine !== renderingEngineRef.current) return false;
    stack.ready = true;
    const viewportWindowLevel = new ViewportWindowLevel(windowLevel, value => updateWindowLevelState(viewportId, value));
    viewportWindowLevelsRef.current.set(viewportId, viewportWindowLevel);
    viewportWindowLevel.apply(viewport, windowLevel);
    setState(previous => {
      const viewports = previous.viewports.map(item => item.id === viewportId ? {
        ...item, series: loaded.series, instance, imageIndex,
        windowLevel, isLoaded: true, error: undefined,
      } : item);
      const active = previous.activeViewportId === viewportId;
      return { ...previous, viewports, ...(active ? {
        currentSeries: loaded.series, currentInstance: instance, imageIndex, windowLevel,
      } : {}) };
    });
    seriesPreloader.setStack(viewportId, loaded.imageIds);
    prioritizeSeriesPreload(viewportId, imageIndex);
    return true;
  }, [fetchSeries, prioritizeSeriesPreload, seriesPreloader, updateWindowLevelState]);

  useEffect(() => {
    if (!cornerstoneReady || !layoutVersion || !state.currentStudy) return;
    const requestId = layoutRequestRef.current;
    let disposed = false;
    const initializeLayout = async () => {
      await new Promise(resolve => window.requestAnimationFrame(resolve));
      if (disposed || requestId !== layoutRequestRef.current) return;
      resizeObserverRef.current?.disconnect();
      for (const element of viewportElementsRef.current.values()) {
        element.removeEventListener(STACK_NEW_IMAGE, handleStackNewImage);
        element.removeEventListener(Enums.Events.IMAGE_RENDERED, handleImageRendered);
        element.removeEventListener(VOI_MODIFIED, handleVoiModified);
        element.removeEventListener(STACK_VIEWPORT_SCROLL, handleViewportScroll);
      }
      cornerstoneTools.ToolGroupManager.destroyToolGroup(TOOL_GROUP_ID);
      renderingEngineRef.current?.destroy();
      stacksRef.current.clear();
      viewportWindowLevelsRef.current.clear();
      const engine = createRenderingEngine(RENDERING_ENGINE_ID);
      renderingEngineRef.current = engine;
      const viewportIds = state.viewports.map(viewport => viewport.id);
      for (const viewportId of viewportIds) {
        const element = viewportElementsRef.current.get(viewportId);
        if (!element) throw new Error('No se pudo preparar uno de los viewports.');
        engine.enableElement({ viewportId, element, type: Enums.ViewportType.STACK });
        element.addEventListener(STACK_NEW_IMAGE, handleStackNewImage);
        element.addEventListener(Enums.Events.IMAGE_RENDERED, handleImageRendered);
        element.addEventListener(VOI_MODIFIED, handleVoiModified);
        element.addEventListener(STACK_VIEWPORT_SCROLL, handleViewportScroll);
      }
      const toolGroup = createToolGroup(TOOL_GROUP_ID);
      if (!toolGroup) throw new Error('No se pudo crear el grupo de herramientas clínicas.');
      toolGroupRef.current = toolGroup;
      setupToolGroup(
        toolGroup,
        viewportIds,
        RENDERING_ENGINE_ID,
        mouseToolBindingsRef.current,
        shiftMouseToolBindingsRef.current,
      );
      if (referenceLinesEnabledRef.current) {
        const sourceViewportId = referenceLinesSourceViewportRef.current || viewportIds[0];
        if (sourceViewportId) {
          toolGroup.setToolConfiguration(cornerstoneTools.ReferenceLinesTool.toolName, {
            sourceViewportId,
            enforceSameFrameOfReference: true,
            showFullDimension: true,
          });
          toolGroup.setToolEnabled(cornerstoneTools.ReferenceLinesTool.toolName);
        }
      }
      resizeObserverRef.current = new ResizeObserver(scheduleRenderingEngineResize);
      viewportIds.forEach(id => resizeObserverRef.current?.observe(viewportElementsRef.current.get(id)!));
      configureDicomLoader(await getDicomRequestHeaders('application/dicom'));
      const results = await Promise.allSettled(state.viewports.map(viewport =>
        viewport.series ? loadIntoViewport(
          viewport.id,
          viewport.series.studyInstanceUID || state.currentStudy!.studyInstanceUID,
          viewport.series,
          requestId
        ) : Promise.resolve()));
      if (disposed || requestId !== layoutRequestRef.current) return;
      const failure = results.find(result => result.status === 'rejected') as PromiseRejectedResult | undefined;
      setState(previous => ({ ...previous, isLoading: false,
        isLoaded: state.viewports.some((viewport, index) => Boolean(viewport.series) && results[index].status === 'fulfilled'),
        error: failure ? (failure.reason instanceof Error ? failure.reason.message : 'No se pudo cargar una serie del protocolo.') : null,
      }));
      if (referenceLinesEnabledRef.current) refreshReferenceLines(referenceLinesSourceViewportRef.current || state.viewports[0]?.id);
      void preloadStudy(state.currentStudy!);
    };
    void initializeLayout().catch(error => {
      if (!disposed) setState(previous => ({ ...previous, isLoading: false, error: error instanceof Error ? error.message : 'No se pudo aplicar el protocolo.' }));
    });
    return () => { disposed = true; };
    // layoutVersion owns viewport recreation; navigation state must not recreate the grid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cornerstoneReady, layoutVersion, scheduleRenderingEngineResize]);

  const applyProtocolLayout = useCallback((layout: HangingLayout, assignments: HangingAssignment[]) => {
    disabledViewportLinksRef.current.clear();
    publishViewportLinks([]);
    clearViewerAnnotations();
    seriesPreloader.clearViewports();
    seriesRequestsRef.current.clear();
    layoutRequestRef.current += 1;
    const viewports: ClinicalViewportState[] = assignments.map(assignment => ({
      id: `clinicalViewport-${assignment.slot}`, slot: assignment.slot, label: assignment.label,
      series: assignment.series || null, instance: null, imageIndex: 0,
      windowLevel: defaultWindowLevel, isLoaded: false,
    }));
    const first = viewports.find(viewport => viewport.series) || viewports[0];
    setState(previous => ({ ...previous, layoutMode: layout as ViewerLayoutMode, viewports,
      activeViewportId: first?.id || 'clinicalViewport-0', currentSeries: first?.series || null,
      currentInstance: null, imageIndex: 0, windowLevel: defaultWindowLevel,
      isLoading: true, isLoaded: false, error: null,
    }));
    setLayoutVersion(previous => previous + 1);
  }, [clearViewerAnnotations, publishViewportLinks, seriesPreloader]);

  const loadSeries = useCallback(async (studyUID: string, series: DicomSeries, viewportId = state.activeViewportId, initialImageIndex = 0) => {
    clearViewerAnnotations();
    setState(previous => ({ ...previous, isLoading: true, error: null }));
    try {
      if (!await loadIntoViewport(viewportId, studyUID, series, undefined, initialImageIndex)) return false;
      setState(previous => ({ ...previous, isLoading: false, isLoaded: true }));
      return true;
    } catch (error) {
      setState(previous => ({ ...previous, isLoading: false, error: error instanceof Error ? error.message : 'No se pudo cargar la serie.' }));
      return false;
    }
  }, [clearViewerAnnotations, loadIntoViewport, state.activeViewportId]);

  useEffect(() => {
    let cancelled = false;
    const scope: StudySeriesRequests = {
      studyUID: studyInstanceUID, controller: new AbortController(), series: new Map(), preloadStarted: false,
    };
    studySeriesRef.current = scope;
    seriesPreloader.clear();
    seriesRequestsRef.current.clear();
    layoutRequestRef.current += 1;
    disabledViewportLinksRef.current.clear();
    publishViewportLinks([]);
    setState(previous => ({ ...previous, isLoading: true, isLoaded: false, error: null }));
    setInstanceStudyNotes({});
    progressTracker.reset();
    clearViewerAnnotations(); clearPresentationAnnotations(); setPresentationStates([]); setActivePresentationStateUID(null); purgeMemoryCache();
    void Promise.all([dicomWebService.getStudyByUID(studyInstanceUID), dicomWebService.getStudySeries(studyInstanceUID)])
      .then(([study, allSeries]) => {
        if (cancelled) return;
        if (!study) throw new Error('El estudio solicitado no está disponible o no está autorizado.');
        const series = allSeries.filter(entry => isClinicalImageModality(entry.modality));
        if (!series.length) throw new Error('El estudio no contiene series de imágenes.');
        setState(previous => ({ ...previous, currentStudy: { ...study, series }, isLoading: false }));
        if (!isShareAccess() || isPresentationStateShareEnabled()) {
          void dicomWebService.getPresentationStates(studyInstanceUID).then(items => {
            if (!cancelled) addPresentationStates(items);
          }).catch(() => {});
        }
      })
      .catch(error => {
        if (!cancelled) setState(previous => ({ ...previous, isLoading: false, error: error instanceof Error ? error.message : 'No se pudo cargar el estudio.' }));
      });
    return () => {
      cancelled = true;
      scope.controller.abort();
      studySeriesRef.current = null;
    };
  }, [addPresentationStates, clearPresentationAnnotations, clearViewerAnnotations, progressTracker, publishViewportLinks, seriesPreloader, studyInstanceUID]);

  const selectViewport = useCallback((viewportId: string) => {
    setState(previous => {
      const selected = previous.viewports.find(viewport => viewport.id === viewportId);
      return selected ? { ...previous, activeViewportId: viewportId, currentSeries: selected.series,
        currentInstance: selected.instance, imageIndex: selected.imageIndex, windowLevel: selected.windowLevel } : previous;
    });
    referenceLinesSourceViewportRef.current = viewportId;
    refreshReferenceLines(viewportId);
  }, [refreshReferenceLines]);

  const activeViewport = useMemo(() => state.viewports.find(viewport => viewport.id === state.activeViewportId), [state.activeViewportId, state.viewports]);

  const activeImageId = activeViewport && stacksRef.current.get(activeViewport.id)?.imageIds[activeViewport.imageIndex];
  const preferredPresentation = activeViewport?.instance && presentationStates.find(item =>
    isPresentationStateForInstance(item, activeViewport.instance!));
  const activeViewportId = activeViewport?.id;

  useEffect(() => {
    if (!activeViewportId || !activeImageId) return;
    const applied = appliedPresentationRef.current;
    if (applied?.viewportId === activeViewportId && applied.imageId === activeImageId &&
      presentationStates.some(item => item.sopInstanceUID === applied.uid)) return;
    if (preferredPresentation && !viewportWindowLevelsRef.current.get(activeViewportId)?.hasManualAdjustment) {
      applyPresentationState(preferredPresentation, activeViewportId);
    } else {
      clearPresentationAnnotations();
      refreshMeasurements();
    }
  }, [activeViewportId, activeImageId, preferredPresentation, presentationStates,
    applyPresentationState, clearPresentationAnnotations, refreshMeasurements]);

  const setWindowLevel = useCallback((windowWidth: number, windowCenter: number) => {
    applyWindowLevel(state.activeViewportId, { windowWidth, windowCenter }, true);
  }, [applyWindowLevel, state.activeViewportId]);

  const resetView = useCallback(() => {
    const viewport = renderingEngineRef.current?.getViewport(state.activeViewportId);
    if (!viewport || !activeViewport?.instance) return;
    const windowLevel = chooseWindowLevel(activeViewport.instance);
    viewport.setProperties({ invert: false });
    applyWindowLevel(state.activeViewportId, windowLevel, true);
    resetViewportCamera(viewport);
  }, [activeViewport?.instance, applyWindowLevel, state.activeViewportId]);

  const resetWindowLevel = useCallback(() => {
    if (activeViewport?.instance) applyWindowLevel(state.activeViewportId, chooseWindowLevel(activeViewport.instance), true);
  }, [activeViewport?.instance, applyWindowLevel, state.activeViewportId]);

  const getRenderViewport = useCallback((viewportId: string) =>
    renderingEngineRef.current?.getViewport(viewportId), []);

  const clearImageAnnotations = useCallback(() => {
    const viewport = renderingEngineRef.current?.getViewport(state.activeViewportId);
    const imageId = viewport?.getCurrentImageId?.();
    if (!imageId) return;
    const items = cornerstoneTools.annotation.state.getAllAnnotations().filter(annotation =>
      annotation.metadata?.referencedImageId === imageId && MEASUREMENT_TOOL_NAMES.has(getAnnotationToolName(annotation)));
    if (!items.length || !window.confirm('¿Eliminar las anotaciones de la imagen activa?')) return;
    if (cornerstoneTools.state.isInteractingWithTool) cornerstoneTools.cancelActiveManipulations(viewport.element);
    items.forEach(annotation => {
      if (annotation.annotationUID && cornerstoneTools.annotation.state.getAnnotation(annotation.annotationUID)) {
        cornerstoneTools.annotation.state.removeAnnotation(annotation.annotationUID);
      }
    });
    refreshMeasurements();
    renderingEngineRef.current?.render();
  }, [refreshMeasurements, state.activeViewportId]);

  const invertColors = useCallback(() => {
    const viewport = renderingEngineRef.current?.getViewport(state.activeViewportId);
    if (!viewport) return;
    viewport.setProperties({ invert: !viewport.getProperties().invert }); viewport.render();
  }, [state.activeViewportId]);

  const undoLastAnnotation = useCallback(() => undoClinicalAction(), []);
  const redoLastAnnotation = useCallback(() => redoClinicalAction(), []);

  const setReferenceLinesEnabled = useCallback((enabled: boolean, sourceViewportId = state.activeViewportId) => {
    referenceLinesEnabledRef.current = enabled;
    referenceLinesSourceViewportRef.current = sourceViewportId;
    setReferenceLinesEnabledState(enabled);

    const toolGroup = toolGroupRef.current;
    if (!toolGroup) return;
    if (!enabled) {
      toolGroup.setToolDisabled(cornerstoneTools.ReferenceLinesTool.toolName);
      return;
    }

    toolGroup.setToolConfiguration(cornerstoneTools.ReferenceLinesTool.toolName, {
      sourceViewportId,
      enforceSameFrameOfReference: true,
      showFullDimension: true,
    });
    toolGroup.setToolEnabled(cornerstoneTools.ReferenceLinesTool.toolName);
  }, [state.activeViewportId]);

  const applyMousePreferences = useCallback((bindings: ViewerMouseBindings, shiftBindings: MouseToolBindings) => {
    mouseToolBindingsRef.current = bindings;
    shiftMouseToolBindingsRef.current = shiftBindings;
    setMouseToolBindings(bindings);
    setShiftMouseToolBindings(shiftBindings);
    if (toolGroupRef.current) applyMouseToolBindings(toolGroupRef.current, bindings, shiftBindings);
  }, []);

  const setPrimaryTool = useCallback((toolName: PrimaryTool) => {
    applyMousePreferences({ ...mouseToolBindingsRef.current, primary: toolName }, shiftMouseToolBindingsRef.current);
  }, [applyMousePreferences]);

  const setMouseToolBinding = useCallback((button: ConfigurableMouseButton, toolName: ClinicalMouseTool) => {
    applyMousePreferences({ ...mouseToolBindingsRef.current, [button]: toolName }, shiftMouseToolBindingsRef.current);
  }, [applyMousePreferences]);

  const setShiftMouseToolBinding = useCallback((button: ConfigurableMouseButton, toolName: ClinicalMouseTool) => {
    applyMousePreferences(mouseToolBindingsRef.current, { ...shiftMouseToolBindingsRef.current, [button]: toolName });
  }, [applyMousePreferences]);

  const setImageIndex = useCallback(async (requestedIndex: number, viewportId = state.activeViewportId) => {
    const stack = stacksRef.current.get(viewportId);
    const viewport = renderingEngineRef.current?.getViewport(viewportId);
    if (!stack || !viewport || !stack.instances.length) return false;
    const imageIndex = Math.max(0, Math.min(stack.instances.length - 1, Math.round(requestedIndex)));
    const instance = stack.instances[imageIndex] || null;
    setState(previous => {
      const viewports = previous.viewports.map(item => item.id === viewportId
        ? { ...item, imageIndex, instance }
        : item);
      return previous.activeViewportId === viewportId
        ? { ...previous, viewports, imageIndex, currentInstance: instance }
        : { ...previous, viewports };
    });
    prioritizeSeriesPreload(viewportId, imageIndex);
    syncLinkedScroll(viewportId, imageIndex);
    try {
      if (viewport.getCurrentImageId?.() !== stack.imageIds[imageIndex]) await viewport.setImageIdIndex(imageIndex);
      return stacksRef.current.get(viewportId) === stack && viewport.getCurrentImageId?.() === stack.imageIds[imageIndex];
    } catch (error) {
      setState(previous => ({
        ...previous,
        error: error instanceof Error ? error.message : 'No se pudo cambiar de instancia.',
      }));
      return false;
    }
  }, [prioritizeSeriesPreload, state.activeViewportId, syncLinkedScroll]);

  const selectMeasurement = useCallback((measurement: ViewerMeasurement) => {
    if (measurement.viewportId) selectViewport(measurement.viewportId);
    if (measurement.imageIndex >= 0 && measurement.viewportId) {
      void setImageIndex(measurement.imageIndex, measurement.viewportId);
    }

    cornerstoneTools.annotation.selection.setAnnotationSelected(measurement.annotationUID);
    const viewport = measurement.viewportId
      ? renderingEngineRef.current?.getViewport(measurement.viewportId)
      : renderingEngineRef.current?.getViewport(state.activeViewportId);
    viewport?.render?.();
    refreshMeasurements();
  }, [refreshMeasurements, selectViewport, setImageIndex, state.activeViewportId]);

  const removeMeasurement = useCallback((annotationUID: string): boolean => {
    const annotation = cornerstoneTools.annotation.state.getAnnotation(annotationUID);
    if (!annotation) return false;
    cornerstoneTools.annotation.state.removeAnnotation(annotationUID);
    renderingEngineRef.current?.getViewports?.().forEach((viewport: any) => viewport.render?.());
    refreshMeasurements();
    return true;
  }, [refreshMeasurements]);

  const removeSelectedMeasurements = useCallback((): boolean => {
    const selectedUIDs = new Set(
      cornerstoneTools.annotation.selection.getAnnotationsSelected()
        .filter(annotationUID => measurements.some(measurement => measurement.annotationUID === annotationUID))
    );
    // Include the React state as a fallback: selection events are dispatched
    // synchronously by Cornerstone, but React may not have rendered the new
    // selection yet when the keyboard event arrives.
    measurements
      .filter(measurement => measurement.selected)
      .forEach(measurement => selectedUIDs.add(measurement.annotationUID));
    if (!selectedUIDs.size) return false;
    selectedUIDs.forEach(annotationUID => cornerstoneTools.annotation.state.removeAnnotation(annotationUID));
    renderingEngineRef.current?.getViewports?.().forEach((viewport: any) => viewport.render?.());
    refreshMeasurements();
    return true;
  }, [measurements, refreshMeasurements]);

  return { state, instanceStudyNotes, instanceProgress, registerViewportElement, applyProtocolLayout, loadSeries, selectViewport,
    getSeriesWithInstances, addPresentationStates, getDisplayedViewportInstance,
    setWindowLevel, resetWindowLevel, resetView, invertColors, getRenderViewport, clearImageAnnotations, undoLastAnnotation, redoLastAnnotation, mouseToolBindings,
    setPrimaryTool, setMouseToolBinding, shiftMouseToolBindings, setShiftMouseToolBinding, applyMousePreferences, setImageIndex,
    referenceLinesEnabled, setReferenceLinesEnabled, measurements, completedMeasurementUID, selectMeasurement,
    viewportLinks, toggleViewportLink,
    removeMeasurement, removeSelectedMeasurements, presentationStates, activePresentationStateUID,
    applyPresentationState, savePresentationState, deletePresentationState, isSavingPresentationState };
}
