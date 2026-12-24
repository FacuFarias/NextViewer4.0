import type { DicomInstance } from '../types/dicom';
import type { DicomDataset } from '../types/dicomTags';
import { getPersonalizationAccessToken } from './tokenHandoff';

export interface ImageReference {
  sopInstanceUID: string;
  frameNumber?: number;
}

export interface KeyImage extends ImageReference {
  seriesInstanceUID: string;
}

export function matchesImage(reference: ImageReference, instance: DicomInstance): boolean {
  return reference.sopInstanceUID === instance.sopInstanceUID &&
    (reference.frameNumber === undefined || reference.frameNumber === (instance.frameNumber ?? 1));
}

export function firstKeyImageIndex(
  instances: DicomInstance[], measurements: ImageReference[], keyImages: ImageReference[],
): number {
  const measuredIndex = instances.findIndex(instance => measurements.some(reference => matchesImage(reference, instance)));
  return measuredIndex >= 0 ? measuredIndex
    : instances.findIndex(instance => keyImages.some(reference => matchesImage(reference, instance)));
}

function sequence(dataset: DicomDataset, tag: string): DicomDataset[] {
  return (dataset[tag]?.Value || []).filter((item): item is DicomDataset =>
    Boolean(item && typeof item === 'object' && !Array.isArray(item)));
}

function value(dataset: DicomDataset, tag: string): string {
  return String(dataset[tag]?.Value?.[0] ?? '');
}

// Clinical selection titles from DICOM CID 7010. IOCM rejection notes and manifests are excluded.
const KEY_IMAGE_TITLES = new Set([
  '113000', '113002', '113003', '113004', '113005', '113006', '113007', '113008', '113009',
  '113013', '113018', '113020', '113021', '113036', '128181', '128195',
]);

export function parseKeyObjectSelection(dataset: DicomDataset, studyUID: string): KeyImage[] {
  const title = sequence(dataset, '0040A043')[0];
  if (!title || value(title, '00080102') !== 'DCM' || !KEY_IMAGE_TITLES.has(value(title, '00080100'))) return [];
  const imageSeries = new Map<string, string>();
  for (const study of sequence(dataset, '0040A375')) {
    if (value(study, '0020000D') !== studyUID) continue;
    for (const series of sequence(study, '00081115')) {
      const seriesInstanceUID = value(series, '0020000E');
      if (!seriesInstanceUID) continue;
      for (const image of sequence(series, '00081199')) {
        imageSeries.set(value(image, '00081155'), seriesInstanceUID);
      }
    }
  }
  return sequence(dataset, '0040A730')
    .filter(item => value(item, '0040A040') === 'IMAGE')
    .flatMap(item => sequence(item, '00081199').flatMap(reference => {
      const sopInstanceUID = value(reference, '00081155');
      const seriesInstanceUID = imageSeries.get(sopInstanceUID);
      if (!sopInstanceUID || !seriesInstanceUID) return [];
      const rawFrames = reference['00081160']?.Value;
      if (!rawFrames?.length) return [{ sopInstanceUID, seriesInstanceUID }];
      return rawFrames.map(Number).filter(frameNumber => Number.isSafeInteger(frameNumber) && frameNumber > 0)
        .map(frameNumber => ({ sopInstanceUID, seriesInstanceUID, frameNumber }));
    }));
}

async function request<T>(path: string, method: 'GET' | 'PUT', signal?: AbortSignal): Promise<T> {
  const token = getPersonalizationAccessToken();
  if (!token) throw new Error('Abra el estudio desde su sesión de personal de NextRIS.');
  const response = await fetch(`/nextris-api/viewer/key-images/${path}`, {
    method, headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal,
  });
  const result = await response.json();
  if (!response.ok || !result.success) throw new Error(result.message || 'No se pudo acceder a las imágenes clave.');
  return result.data;
}

export function listViewerKeyImages(studyUID: string, signal: AbortSignal): Promise<KeyImage[]> {
  return request(encodeURIComponent(studyUID), 'GET', signal);
}

export function markViewerKeyImage(studyUID: string, image: KeyImage, signal: AbortSignal): Promise<KeyImage> {
  return request([studyUID, image.seriesInstanceUID, image.sopInstanceUID, String(image.frameNumber ?? 1)]
    .map(encodeURIComponent).join('/'), 'PUT', signal);
}
