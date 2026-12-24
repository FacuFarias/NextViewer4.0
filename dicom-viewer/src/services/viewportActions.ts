import type { Viewport } from '@cornerstonejs/core';

export type CameraAction = 'flipHorizontal' | 'flipVertical' | 'rotateRight' | 'rotateLeft' |
  'zoomIn' | 'zoomOut' | 'zoomFit' | 'panLeft' | 'panRight' | 'panUp' | 'panDown';

export function applyCameraAction(viewport: Viewport | undefined, action: CameraAction): void {
  if (!viewport) return;
  const presentation = viewport.getViewPresentation();
  const pan = viewport.getPan();
  const step = 32;
  switch (action) {
    case 'flipHorizontal':
      viewport.setCamera({ flipHorizontal: !presentation.flipHorizontal });
      break;
    case 'flipVertical':
      viewport.setCamera({ flipVertical: !presentation.flipVertical });
      break;
    case 'rotateRight':
    case 'rotateLeft':
      viewport.setViewPresentation({ ...presentation, rotation: ((presentation.rotation || 0) + (action === 'rotateRight' ? 90 : 270)) % 360 });
      break;
    case 'zoomIn':
    case 'zoomOut':
      viewport.setZoom(Math.max(0.1, Math.min(20, viewport.getZoom() * (action === 'zoomIn' ? 1.2 : 1 / 1.2))));
      break;
    case 'zoomFit':
      viewport.setViewPresentation({ ...presentation, zoom: 1, pan: [0, 0] });
      break;
    case 'panLeft':
      viewport.setPan([pan[0] - step, pan[1]]);
      break;
    case 'panRight':
      viewport.setPan([pan[0] + step, pan[1]]);
      break;
    case 'panUp':
      viewport.setPan([pan[0], pan[1] - step]);
      break;
    case 'panDown':
      viewport.setPan([pan[0], pan[1] + step]);
      break;
  }
  viewport.render();
}

export function resetViewportCamera(viewport: Viewport): void {
  viewport.resetCamera();
  viewport.setCamera({ flipHorizontal: false, flipVertical: false });
  viewport.setViewPresentation({ ...viewport.getViewPresentation(), rotation: 0, zoom: 1, pan: [0, 0] });
  viewport.render();
}
