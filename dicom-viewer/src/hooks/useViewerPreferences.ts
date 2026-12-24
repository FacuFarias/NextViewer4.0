import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import {
  defaultViewerPreferences, loadViewerPreferences, readLegacyViewerPreferences,
  saveViewerPreferences, ViewerPreferencesError,
  type ViewerPreferences, type ViewerPreferencesSnapshot,
} from '../services/viewerPreferences';

const initialSnapshot = (): ViewerPreferencesSnapshot => ({ preferences: defaultViewerPreferences(), revision: 0 });

export function useViewerPreferences(canPersist: boolean, studyInstanceUID: string) {
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const [draft, setDraft] = useState(() => snapshot.preferences);
  const [legacyPreferences] = useState(readLegacyViewerPreferences);
  const [loading, setLoading] = useState(canPersist);
  const [loaded, setLoaded] = useState(!canPersist);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [reload, setReload] = useState(0);
  const saveRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setConflict(false);
    setSaved(false);
    setSaving(false);
    if (!canPersist) {
      const defaults = initialSnapshot();
      setSnapshot(defaults);
      setDraft(defaults.preferences);
      setLoaded(true);
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoaded(false);
    void loadViewerPreferences(controller.signal).then(next => {
      if (controller.signal.aborted) return;
      setSnapshot(next);
      setDraft(next.preferences);
      setLoaded(true);
    }).catch(loadError => {
      if (!controller.signal.aborted) setError(loadError instanceof Error ? loadError.message : 'No se pudieron cargar las preferencias.');
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => {
      controller.abort();
      saveRequest.current?.abort();
      saveRequest.current = null;
    };
  }, [canPersist, studyInstanceUID, reload]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(snapshot.preferences);
  const beginEditing = () => {
    setDraft(snapshot.preferences);
    setSaved(false);
    if (loaded && !conflict) setError('');
  };

  const changeDraft = (change: SetStateAction<ViewerPreferences>) => {
    setDraft(change);
    setSaved(false);
    if (loaded && !conflict) setError('');
  };

  const save = async () => {
    if (loading || !loaded || saveRequest.current || conflict) return;
    if (!canPersist) {
      setSnapshot({ preferences: draft, revision: 0 });
      setSaved(true);
      return;
    }

    const controller = new AbortController();
    saveRequest.current = controller;
    setSaving(true);
    setError('');
    try {
      const next = await saveViewerPreferences(draft, snapshot.revision, controller.signal);
      if (controller.signal.aborted) return;
      setSnapshot(next);
      setDraft(next.preferences);
      setSaved(true);
    } catch (saveError) {
      if (controller.signal.aborted) return;
      setError(saveError instanceof Error ? saveError.message : 'No se pudieron guardar las preferencias.');
      setConflict(saveError instanceof ViewerPreferencesError && saveError.status === 409);
    } finally {
      if (saveRequest.current === controller) {
        saveRequest.current = null;
        setSaving(false);
      }
    }
  };

  const reloadPreferences = useCallback(() => setReload(value => value + 1), []);

  return {
    preferences: snapshot.preferences, draft, changeDraft, beginEditing, dirty,
    legacyPreferences: canPersist && loaded && snapshot.revision === 0 ? legacyPreferences : null,
    loading, loaded, saving, saved, error, conflict, reloadPreferences, save,
    canSave: loaded && !loading && !saving && !conflict && (dirty || canPersist && snapshot.revision === 0 && !saved),
  };
}
