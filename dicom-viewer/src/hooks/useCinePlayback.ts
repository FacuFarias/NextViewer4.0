import { useEffect, useRef, useState } from 'react';

interface Props {
  viewportId?: string;
  seriesUID?: string;
  imageIndex: number;
  imageCount: number;
  enabled: boolean;
  setImageIndex: (index: number, viewportId?: string) => Promise<boolean>;
}

export function useCinePlayback({ viewportId, seriesUID, imageIndex, imageCount, enabled, setImageIndex }: Props) {
  const [playing, setPlaying] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(false);
  const [fps, setFps] = useState(12);
  const indexRef = useRef(imageIndex);
  useEffect(() => { indexRef.current = imageIndex; }, [imageIndex]);
  useEffect(() => { setPlaying(false); }, [viewportId, seriesUID, enabled]);

  useEffect(() => {
    if (!playing || !enabled || !viewportId || imageCount < 2) return;
    let cancelled = false;
    let timer = 0;
    const frame = async () => {
      const started = performance.now();
      const next = (indexRef.current + 1) % imageCount;
      const displayed = await setImageIndex(next, viewportId);
      if (cancelled) return;
      if (!displayed) { setPlaying(false); return; }
      indexRef.current = next;
      timer = window.setTimeout(frame, Math.max(0, 1000 / fps - (performance.now() - started)));
    };
    timer = window.setTimeout(frame, 1000 / fps);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [enabled, fps, imageCount, playing, seriesUID, setImageIndex, viewportId]);

  return {
    playing, controlsVisible, fps, setFps,
    stop: () => setPlaying(false),
    togglePlay: () => {
      if (enabled && imageCount > 1) {
        if (!playing) setControlsVisible(true);
        setPlaying(previous => !previous);
      }
    },
    toggleControls: () => setControlsVisible(previous => !previous),
  };
}
