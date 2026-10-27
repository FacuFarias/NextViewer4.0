import { useEffect, useState, useSyncExternalStore } from 'react';
import { Enums, eventTarget } from '../services/cornerstone';
import { InstanceProgressTracker } from '../services/instanceProgress';

export function useInstanceProgress() {
  const [tracker] = useState(() => new InstanceProgressTracker());
  const instanceProgress = useSyncExternalStore(tracker.subscribe, tracker.getSnapshot, tracker.getSnapshot);

  useEffect(() => {
    const added = (event: Event) => {
      const imageId = (event as CustomEvent).detail?.image?.imageId;
      if (imageId) tracker.setDownloaded(imageId, true);
    };
    const removed = (event: Event) => {
      const imageId = (event as CustomEvent).detail?.imageId;
      if (imageId) tracker.setDownloaded(imageId, false);
    };
    eventTarget.addEventListener(Enums.Events.IMAGE_CACHE_IMAGE_ADDED, added);
    eventTarget.addEventListener(Enums.Events.IMAGE_CACHE_IMAGE_REMOVED, removed);
    return () => {
      eventTarget.removeEventListener(Enums.Events.IMAGE_CACHE_IMAGE_ADDED, added);
      eventTarget.removeEventListener(Enums.Events.IMAGE_CACHE_IMAGE_REMOVED, removed);
    };
  }, [tracker]);

  return { tracker, instanceProgress };
}
