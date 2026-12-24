import { useEffect, useState } from 'react';
import { Enums, getEnabledElement } from '@cornerstonejs/core';
import { getMeasurementUnit } from '../services/measurementCalibration';

interface Props {
  viewportId: string;
  showScale: boolean;
  pixelSpacing?: number[];
}

interface DisplayState {
  width: number;
  label: string;
  orientation: string;
}

function niceScale(maximum: number): number {
  if (!Number.isFinite(maximum) || maximum <= 0) return 0;
  const magnitude = 10 ** Math.floor(Math.log10(maximum));
  return [5, 2, 1].map(value => value * magnitude).find(value => value <= maximum) || magnitude / 2;
}

export default function ViewportDisplayOverlay({ viewportId, showScale, pixelSpacing }: Props) {
  const [display, setDisplay] = useState<DisplayState>({ width: 0, label: '', orientation: '' });
  useEffect(() => {
    const element = document.getElementById(viewportId);
    if (!(element instanceof HTMLDivElement)) return;
    const update = () => {
      const viewport = getEnabledElement(element)?.viewport;
      if (!viewport) return;
      const presentation = viewport.getViewPresentation();
      const rotation = Math.round((presentation.rotation || 0) % 360);
      const orientation = [presentation.flipHorizontal && 'Volteo H', presentation.flipVertical && 'Volteo V',
        rotation && `Rotación ${rotation}°`].filter(Boolean).join(' · ');
      let width = 0, label = '';
      if (showScale && element.clientWidth > 0) {
        try {
          const centerY = element.clientHeight / 2;
          const worldStart = viewport.canvasToWorld([0, centerY]);
          const worldEnd = viewport.canvasToWorld([100, centerY]);
          const unit = getMeasurementUnit(pixelSpacing);
          // A physical ruler is displayed only with calibrated spatial metadata.
          const imageData = 'getImageData' in viewport && typeof viewport.getImageData === 'function'
            ? viewport.getImageData()?.imageData : undefined;
          const start = unit === 'mm' ? worldStart : imageData?.worldToIndex?.(worldStart);
          const end = unit === 'mm' ? worldEnd : imageData?.worldToIndex?.(worldEnd);
          if (start && end) {
            const distance = Math.hypot(...start.map((value: number, index: number) => value - end[index]));
            const maxPixels = Math.min(150, element.clientWidth * .3);
            const scale = niceScale(distance * maxPixels / 100);
            if (distance > 0 && scale > 0) {
              width = scale * 100 / distance;
              label = `${Number(scale.toPrecision(3))} ${unit}`;
            }
          }
        } catch {
          // The image or volume may not be initialized yet.
        }
      }
      setDisplay(previous => previous.width === width && previous.label === label && previous.orientation === orientation
        ? previous : { width, label, orientation });
    };
    element.addEventListener(Enums.Events.CAMERA_MODIFIED, update);
    element.addEventListener(Enums.Events.IMAGE_RENDERED, update);
    const observer = new ResizeObserver(update);
    observer.observe(element);
    update();
    return () => {
      observer.disconnect();
      element.removeEventListener(Enums.Events.CAMERA_MODIFIED, update);
      element.removeEventListener(Enums.Events.IMAGE_RENDERED, update);
    };
  }, [viewportId, showScale, pixelSpacing]);
  return <>
    {display.orientation && <span className="viewport-transform-indicator">{display.orientation}</span>}
    {showScale && display.width > 0 && <div className="viewport-scale-overlay" aria-label={`Escala ${display.label}`}>
      <span>{display.label}</span><span className="viewport-scale-ruler" style={{ width: display.width }} />
    </div>}
  </>;
}
