import { describe, expect, it, vi } from 'vitest';
import { ViewportWindowLevel } from './viewportWindowLevel';

const original = { windowWidth: 400, windowCenter: 40 };
const adjusted = { windowWidth: 1500, windowCenter: -600 };
const adjustedRange = { lower: -1350, upper: 150 };
const viewport = () => ({ setProperties: vi.fn(), render: vi.fn() });

describe('window settings across stack images', () => {
  it('keeps numeric/preset adjustments when images with different defaults load', () => {
    const view = viewport();
    const changed = vi.fn();
    const settings = new ViewportWindowLevel(original, changed);
    settings.apply(view, adjusted, true);
    // The CPU renderer can replace properties during image loading.
    for (let index = 0; index < 3; index++) {
      view.setProperties({ voiRange: { lower: index, upper: 200 + index } });
      settings.restore(view);
      expect(view.setProperties).toHaveBeenLastCalledWith({ voiRange: adjustedRange }, true);
    }
    expect(settings.hasManualAdjustment).toBe(true);
    expect(changed).toHaveBeenCalledExactlyOnceWith(adjusted);
  });

  it('keeps mouse adjustments and reports the actual window to the overlay', () => {
    const view = viewport();
    const changed = vi.fn();
    const settings = new ViewportWindowLevel(original, changed);
    settings.handleVoiModified(adjustedRange);
    settings.restore(view);
    expect(changed).toHaveBeenCalledExactlyOnceWith(adjusted);
    expect(settings.hasManualAdjustment).toBe(true);
    expect(view.setProperties).toHaveBeenLastCalledWith({ voiRange: adjustedRange }, true);
  });

  it('ignores unchanged automatic VOI events and invalid ranges', () => {
    const changed = vi.fn();
    const settings = new ViewportWindowLevel(original, changed);
    settings.handleVoiModified({ lower: -160, upper: 240 });
    settings.handleVoiModified({ lower: NaN, upper: 240 });
    settings.handleVoiModified({ lower: 0, upper: Infinity });
    settings.handleVoiModified({ lower: 100, upper: 0 });
    settings.handleVoiModified();
    expect(settings.hasManualAdjustment).toBe(false);
    expect(changed).not.toHaveBeenCalled();
  });

  it('preserves independent settings in different viewports', () => {
    const first = new ViewportWindowLevel(original, vi.fn());
    const second = new ViewportWindowLevel(original, vi.fn());
    const view = viewport();
    first.apply(view, adjusted, true);
    second.restore(view);
    expect(view.setProperties).toHaveBeenLastCalledWith({ voiRange: { lower: -160, upper: 240 } }, true);
    first.restore(view);
    expect(view.setProperties).toHaveBeenLastCalledWith({ voiRange: adjustedRange }, true);
    expect(second.hasManualAdjustment).toBe(false);
  });

  it('keeps an explicit reset across scrolling and allows explicitly selected PRs', () => {
    const view = viewport();
    const settings = new ViewportWindowLevel(original, vi.fn());
    settings.apply(view, adjusted, true);
    settings.apply(view, original, true);
    settings.restore(view);
    expect(view.setProperties).toHaveBeenLastCalledWith({ voiRange: { lower: -160, upper: 240 } }, true);
    expect(settings.hasManualAdjustment).toBe(true);
    settings.apply(view, adjusted);
    expect(settings.hasManualAdjustment).toBe(false);
  });
});
