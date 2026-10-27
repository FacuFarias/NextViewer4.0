import { describe, expect, it, vi } from 'vitest';
import type { DicomInstance } from '../types/dicom';
import { InstanceProgressTracker, instanceProgressKey } from './instanceProgress';

const instances = [1, 2, 3].map(number => ({
  sopInstanceUID: `1.2.${number}`, instanceNumber: number,
} as DicomInstance));
const ids = ['image:1', 'image:2', 'image:3'];

describe('instance progress', () => {
  const key = instanceProgressKey('study', 'series');
  function setup() {
    const tracker = new InstanceProgressTracker();
    tracker.register('study', 'series', instances, ids, () => false);
    return tracker;
  }

  it('distinguishes pending, prefetched, and actually viewed images', () => {
    const tracker = setup();
    tracker.setDownloaded(ids[1], true);
    tracker.markViewed(ids[0]);
    expect(tracker.getSnapshot()[key].map(entry => entry.status)).toEqual(['viewed', 'downloaded', 'pending']);
  });

  it('handles cache eviction without forgetting which images were viewed', () => {
    const tracker = setup();
    tracker.setDownloaded(ids[0], true);
    tracker.markViewed(ids[0]);
    tracker.setDownloaded(ids[1], true);
    tracker.setDownloaded(ids[0], false);
    tracker.setDownloaded(ids[1], false);
    expect(tracker.getSnapshot()[key].map(entry => entry.status)).toEqual(['viewed', 'pending', 'pending']);
    tracker.register('study', 'series', instances, ids, () => false);
    expect(tracker.getSnapshot()[key][0].status).toBe('viewed');
  });

  it('recognizes existing cache entries and keeps studies and series separate', () => {
    const tracker = setup();
    tracker.register('prior', 'series', instances, ['prior:1', 'prior:2', 'prior:3'], id => id === 'prior:2');
    tracker.markViewed('prior:1');
    expect(tracker.getSnapshot()[instanceProgressKey('prior', 'series')].map(entry => entry.status))
      .toEqual(['viewed', 'downloaded', 'pending']);
    expect(tracker.getSnapshot()[key].every(entry => entry.status === 'pending')).toBe(true);
  });

  it('uses a single segment per multiframe SOP and updates it from any of its frames', () => {
    const tracker = new InstanceProgressTracker();
    tracker.register('study', 'series', [instances[0], instances[0], instances[1]], ['frame:1', 'frame:2', ids[1]], () => false);
    tracker.setDownloaded('frame:2', true);
    expect(tracker.getSnapshot()[key]).toHaveLength(2);
    expect(tracker.getSnapshot()[key][0].status).toBe('downloaded');
    tracker.markViewed('frame:1');
    expect(tracker.getSnapshot()[key][0].status).toBe('viewed');
  });

  it('does not notify on repeated renders and clears progress for a new session', () => {
    const tracker = setup();
    const listener = vi.fn();
    tracker.subscribe(listener);
    tracker.markViewed(ids[0]);
    tracker.markViewed(ids[0]);
    expect(listener).toHaveBeenCalledTimes(1);
    tracker.reset();
    tracker.setDownloaded(ids[0], true);
    expect(tracker.getSnapshot()).toEqual({});
  });
});
