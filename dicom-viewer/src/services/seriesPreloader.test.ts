import { describe, expect, it } from 'vitest';
import { SeriesPreloader } from './seriesPreloader';

const ids = (count: number) => Array.from({ length: count }, (_, index) => `image-${index}`);
const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };

function harness(options: { cached?: Set<string>; fail?: (id: string, attempt: number) => boolean } = {}) {
  const calls: string[] = [];
  const counts = new Map<string, number>();
  const release: Array<() => void> = [];
  let active = 0;
  let peak = 0;
  const preloader = new SeriesPreloader({
    isCached: id => options.cached?.has(id) ?? false,
    load: id => new Promise<void>((resolve, reject) => {
      calls.push(id);
      const attempt = (counts.get(id) ?? 0) + 1;
      counts.set(id, attempt);
      peak = Math.max(peak, ++active);
      release.push(() => {
        active--;
        if (options.fail?.(id, attempt)) reject(new Error('Download failed'));
        else resolve();
      });
    }),
  });
  const drain = async () => {
    await settle();
    while (release.length) { release.shift()!(); await settle(); }
  };
  return { preloader, calls, counts, release, drain, peak: () => peak };
}

describe('full series prefetch', () => {
  it('downloads all 451 images without scrolling and never exceeds four requests', async () => {
    const test = harness();
    test.preloader.start('v', ids(451));
    await test.drain();
    expect(new Set(test.calls).size).toBe(451);
    expect(test.calls.length).toBe(451);
    expect(test.peak()).toBe(4);
  });

  it('prioritizes nearby images and changes priority after a scroll', async () => {
    const test = harness();
    test.preloader.start('v', ids(100), 50);
    await settle();
    expect(test.calls).toEqual(['image-50', 'image-49', 'image-51', 'image-48']);
    test.preloader.setCenter('v', 90);
    test.release.shift()!();
    await settle();
    expect(test.calls[4]).toBe('image-90');
    await test.drain();
  });

  it('skips cached images, retries transient failures and bounds permanent failures', async () => {
    const test = harness({ cached: new Set(['image-1']),
      fail: (id, attempt) => id === 'image-0' || (id === 'image-2' && attempt === 1) });
    test.preloader.start('v', ids(4));
    await test.drain();
    expect(test.counts.get('image-1')).toBeUndefined();
    expect(test.counts.get('image-0')).toBe(3);
    expect(test.counts.get('image-2')).toBe(2);
    expect(test.counts.get('image-3')).toBe(1);
  });

  it('does not repeatedly download completed images when the cache evicts them', async () => {
    const test = harness(); // isCached remains false after each completed request.
    test.preloader.start('v', ids(12));
    await test.drain();
    test.preloader.setCenter('v', 11);
    await settle();
    expect(test.calls).toHaveLength(12);
  });

  it('shares requests and the concurrency limit across viewports', async () => {
    const test = harness();
    test.preloader.start('a', ids(12));
    test.preloader.start('b', ids(12));
    await test.drain();
    expect(test.calls).toHaveLength(12);
    expect(test.peak()).toBe(4);
  });

  it('drops the replaced series queue while allowing other viewports to finish', async () => {
    const test = harness();
    test.preloader.start('a', ids(50));
    test.preloader.start('b', ['other-0', 'other-1']);
    test.preloader.stop('a');
    test.preloader.start('a', ['new-0']);
    await test.drain();
    expect(test.calls.filter(id => id.startsWith('image-'))).toHaveLength(4);
    expect(test.calls).toEqual(expect.arrayContaining(['other-0', 'other-1', 'new-0']));
  });

  it('does not restart canceled downloads when their in-flight requests fail', async () => {
    const test = harness({ fail: id => id.startsWith('image-') });
    test.preloader.start('a', ids(50));
    await settle();
    test.preloader.stopAll();
    test.preloader.start('a', ['new-0']);
    await test.drain();
    expect(test.calls).toEqual([...ids(4), 'new-0']);
    expect(test.peak()).toBe(4);
  });

  it('handles synchronous loader failures without stopping the remaining queue', async () => {
    const calls: string[] = [];
    const test = new SeriesPreloader({ isCached: () => false, load: id => {
      calls.push(id);
      if (id === 'broken') throw new Error('Invalid image');
      return Promise.resolve();
    } });
    test.start('v', ['broken', ...ids(5)]);
    for (let turn = 0; turn < 10; turn++) await settle();
    expect(calls.filter(id => id === 'broken')).toHaveLength(3);
    expect(new Set(calls).size).toBe(6);
  });
});
