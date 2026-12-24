import { describe, expect, it, vi } from 'vitest';
import type { DicomInstance } from '../types/dicom';
import { InstanceProgressTracker, instanceProgressKey } from './instanceProgress';
import { SeriesPreloader } from './seriesPreloader';

const ids = (count: number) => Array.from({ length: count }, (_, index) => `image:${index}`);
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

function controlledLoader() {
  const requests: Array<{ id: string; resolve: () => void }> = [];
  const load = vi.fn((id: string) => new Promise<void>(resolve => requests.push({ id, resolve })));
  return { load, requests };
}

describe('complete series preloading', () => {
  it('loads every instance without scrolling, including images beyond the old six-image range', async () => {
    const imageIds = ids(100);
    const tracker = new InstanceProgressTracker();
    tracker.register('study', 'series', imageIds.map((id, index) => ({
      sopInstanceUID: id, instanceNumber: index + 1,
    } as DicomInstance)), imageIds, () => false);
    const load = vi.fn(async (id: string) => { tracker.setDownloaded(id, true); });
    new SeriesPreloader(load, () => false).setStack('viewport', imageIds);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(100));
    expect(new Set(load.mock.calls.map(([id]) => id))).toEqual(new Set(imageIds));
    expect(tracker.getSnapshot()[instanceProgressKey('study', 'series')]
      .every(instance => instance.status === 'downloaded')).toBe(true);
  });

  it('limits concurrent downloads across viewports and deduplicates shared images', async () => {
    const { load, requests } = controlledLoader();
    const loader = new SeriesPreloader(load, () => false);
    loader.setStack('left', ids(20));
    loader.setStack('right', ids(20));
    for (let batch = 0; batch < 5; batch++) {
      await tick();
      expect(requests).toHaveLength((batch + 1) * 4);
      requests.slice(batch * 4).forEach(request => request.resolve());
    }
    await tick();
    expect(load).toHaveBeenCalledTimes(20);
    expect(new Set(requests.map(request => request.id)).size).toBe(20);
  });

  it('skips cached images and prioritizes remaining images near a new scroll position', async () => {
    const { load, requests } = controlledLoader();
    const loader = new SeriesPreloader(load, id => id === 'image:0', 1);
    loader.setStack('viewport', ids(20));
    await tick();
    expect(requests[0].id).toBe('image:1');
    loader.prioritize('viewport', 18);
    requests[0].resolve();
    await tick();
    expect(requests[1].id).toBe('image:18');
    for (let index = 1; index < 19; index++) {
      requests[index].resolve();
      await tick();
    }
    expect(load).toHaveBeenCalledTimes(19);
    expect(new Set(requests.map(request => request.id))).toEqual(new Set(ids(20).slice(1)));
  });

  it('continues after an instance fails and retries it when the series is selected again', async () => {
    const cached = new Set<string>();
    const load = vi.fn(async (id: string) => {
      if (id === 'image:2') throw new Error('Network error');
      cached.add(id);
    });
    const loader = new SeriesPreloader(load, id => cached.has(id));
    loader.setStack('viewport', ids(20));
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(20));
    expect(cached.size).toBe(19);
    loader.setStack('viewport', ids(20));
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(21));
    expect(load).toHaveBeenLastCalledWith('image:2');
  });

  it('drops pending images from a replaced series while keeping the global concurrency limit', async () => {
    const { load, requests } = controlledLoader();
    const loader = new SeriesPreloader(load, () => false, 2);
    loader.setStack('viewport', ids(20));
    await tick();
    loader.remove('viewport');
    loader.setStack('viewport', ['new:1', 'new:2']);
    await tick();
    expect(requests).toHaveLength(2);
    requests.slice().forEach(request => request.resolve());
    await tick();
    expect(requests.map(request => request.id)).toEqual(['image:0', 'image:1', 'new:1', 'new:2']);
    requests.slice(2).forEach(request => request.resolve());
    await tick();
    expect(load).toHaveBeenCalledTimes(4);
  });

  it('stops queued viewport work on study change or unmount', async () => {
    const { load, requests } = controlledLoader();
    const loader = new SeriesPreloader(load, () => false);
    loader.setStack('left', ids(30));
    loader.setStack('right', ['other:1', 'other:2']);
    await tick();
    loader.clear();
    requests.forEach(request => request.resolve());
    await tick();
    loader.prioritize('left', 20);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it('preloads unopened series and keeps their queue across layout changes', async () => {
    const { load, requests } = controlledLoader();
    const loader = new SeriesPreloader(load, () => false, 1);
    loader.preloadSeries('unopened', ['unopened:1', 'unopened:2']);
    loader.setStack('left', ['left:1', 'left:2']);
    await tick();
    expect(requests[0].id).toBe('unopened:1');
    requests[0].resolve();
    await tick();
    expect(requests[1].id).toBe('left:1');

    loader.clearViewports();
    loader.setStack('new-layout', ['new:1']);
    requests[1].resolve();
    await tick();
    expect(requests[2].id).toBe('new:1');
    requests[2].resolve();
    await tick();
    expect(requests.map(request => request.id)).toEqual(['unopened:1', 'left:1', 'new:1', 'unopened:2']);
    requests[3].resolve();
  });

  it('drops queued work for unopened series when leaving the study', async () => {
    const { load, requests } = controlledLoader();
    const loader = new SeriesPreloader(load, () => false, 1);
    loader.preloadSeries('old', ['old:1', 'old:2']);
    await tick();
    loader.clear();
    loader.preloadSeries('new', ['new:1']);
    requests[0].resolve();
    await tick();
    expect(requests.map(request => request.id)).toEqual(['old:1', 'new:1']);
    requests[1].resolve();
  });

  it('attempts all frames once without a download loop if the memory cache evicts earlier frames', async () => {
    const load = vi.fn(async () => undefined);
    const loader = new SeriesPreloader(load, () => false);
    loader.setStack('viewport', ids(50));
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(50));
    loader.prioritize('viewport', 0);
    await tick();
    expect(load).toHaveBeenCalledTimes(50);
  });
});
