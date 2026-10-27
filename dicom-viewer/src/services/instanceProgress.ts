import type { DicomInstance } from '../types/dicom';

export type InstanceStatus = 'pending' | 'downloaded' | 'viewed';
export interface InstanceProgress {
  sopInstanceUID: string;
  instanceNumber: number;
  status: InstanceStatus;
}
export type SeriesInstanceProgress = Readonly<Record<string, readonly InstanceProgress[]>>;

export const instanceProgressKey = (studyUID: string, seriesUID: string) => `${studyUID}:${seriesUID}`;

/** Session-only progress. Frames of a multiframe SOP share a single marker. */
export class InstanceProgressTracker {
  private series = new Map<string, Array<{ instance: DicomInstance; imageIds: string[] }>>();
  private imageSeries = new Map<string, Set<string>>();
  private downloaded = new Set<string>();
  private viewed = new Set<string>();
  private listeners = new Set<() => void>();
  private snapshot: SeriesInstanceProgress = {};

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getSnapshot = () => this.snapshot;

  register(studyUID: string, seriesUID: string, instances: DicomInstance[], imageIds: string[], isCached: (id: string) => boolean) {
    const key = instanceProgressKey(studyUID, seriesUID);
    const bySop = new Map<string, { instance: DicomInstance; imageIds: string[] }>();
    instances.forEach((instance, index) => {
      const entry = bySop.get(instance.sopInstanceUID) || { instance, imageIds: [] };
      const imageId = imageIds[index];
      entry.imageIds.push(imageId);
      bySop.set(instance.sopInstanceUID, entry);
      const keys = this.imageSeries.get(imageId) || new Set<string>();
      keys.add(key);
      this.imageSeries.set(imageId, keys);
      if (isCached(imageId)) this.downloaded.add(imageId);
      else this.downloaded.delete(imageId);
    });
    this.series.set(key, [...bySop.values()]);
    this.publish([key]);
  }

  setDownloaded(imageId: string, downloaded: boolean) {
    if (!this.imageSeries.has(imageId)) return;
    if (downloaded) this.downloaded.add(imageId);
    else this.downloaded.delete(imageId);
    this.publish(this.imageSeries.get(imageId)!);
  }

  markViewed(imageId: string) {
    if (!this.imageSeries.has(imageId) || this.viewed.has(imageId)) return;
    this.viewed.add(imageId);
    this.publish(this.imageSeries.get(imageId)!);
  }

  reset() {
    this.series.clear();
    this.imageSeries.clear();
    this.downloaded.clear();
    this.viewed.clear();
    this.snapshot = {};
    this.listeners.forEach(listener => listener());
  }

  private publish(keys: Iterable<string>) {
    const changes: Record<string, InstanceProgress[]> = {};
    for (const key of keys) {
      const next = (this.series.get(key) || []).map(({ instance, imageIds }): InstanceProgress => ({
        sopInstanceUID: instance.sopInstanceUID,
        instanceNumber: instance.instanceNumber,
        status: imageIds.some(id => this.viewed.has(id)) ? 'viewed'
          : imageIds.some(id => this.downloaded.has(id)) ? 'downloaded' : 'pending',
      }));
      const previous = this.snapshot[key];
      if (!previous || previous.length !== next.length || next.some((entry, index) =>
        entry.sopInstanceUID !== previous[index].sopInstanceUID || entry.status !== previous[index].status)) {
        changes[key] = next;
      }
    }
    if (!Object.keys(changes).length) return;
    this.snapshot = { ...this.snapshot, ...changes };
    this.listeners.forEach(listener => listener());
  }
}
