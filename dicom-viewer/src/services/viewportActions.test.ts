import { describe, expect, it, vi } from 'vitest';
import type { Viewport } from '@cornerstonejs/core';
import { applyCameraAction, resetViewportCamera } from './viewportActions';

function viewport() {
  return {
    getViewPresentation: vi.fn(() => ({ rotation: 90, zoom: 2, pan: [2, 3], flipHorizontal: false, flipVertical: true })),
    getPan: vi.fn(() => [4, 6]),
    getZoom: vi.fn(() => 2),
    setCamera: vi.fn(), setViewPresentation: vi.fn(), setZoom: vi.fn(), setPan: vi.fn(),
    resetCamera: vi.fn(), render: vi.fn(),
  };
}

describe('keyboard camera operations', () => {
  it('rotates, flips, pans and fits the real viewport presentation', () => {
    const view = viewport();
    const target = view as unknown as Viewport;
    applyCameraAction(target, 'rotateLeft');
    expect(view.setViewPresentation).toHaveBeenLastCalledWith(expect.objectContaining({ rotation: 0 }));
    applyCameraAction(target, 'flipHorizontal');
    expect(view.setCamera).toHaveBeenLastCalledWith({ flipHorizontal: true });
    applyCameraAction(target, 'flipVertical');
    expect(view.setCamera).toHaveBeenLastCalledWith({ flipVertical: false });
    applyCameraAction(target, 'panUp');
    expect(view.setPan).toHaveBeenLastCalledWith([4, -26]);
    applyCameraAction(target, 'zoomIn');
    expect(view.setZoom).toHaveBeenLastCalledWith(2.4);
    applyCameraAction(target, 'zoomFit');
    expect(view.setViewPresentation).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 1, pan: [0, 0] }));
    resetViewportCamera(target);
    expect(view.resetCamera).toHaveBeenCalledOnce();
    expect(view.setCamera).toHaveBeenLastCalledWith({ flipHorizontal: false, flipVertical: false });
    expect(view.setViewPresentation).toHaveBeenLastCalledWith(expect.objectContaining({ rotation: 0, zoom: 1, pan: [0, 0] }));
  });
});
