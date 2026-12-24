import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultViewerPreferences, loadViewerPreferences, readLegacyViewerPreferences, saveViewerPreferences } from './viewerPreferences';
import { getPersonalizationAccessToken } from './tokenHandoff';

vi.mock('./tokenHandoff', () => ({ getPersonalizationAccessToken: vi.fn(() => 'staff-token') }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(getPersonalizationAccessToken).mockReturnValue('staff-token');
});

describe('NextRIS viewer preferences', () => {
  it('loads user preferences and makes a separate, explicit save with the server revision', async () => {
    const preferences = defaultViewerPreferences();
    preferences.shortcuts.nextSeries = ['G'];
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ success: true, data: { preferences, revision: 3 } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ success: true, data: { preferences, revision: 4 } }) });
    vi.stubGlobal('fetch', fetchMock);
    const { signal } = new AbortController();
    expect(await loadViewerPreferences(signal)).toEqual({ preferences, revision: 3 });
    expect(await saveViewerPreferences(preferences, 3, signal)).toEqual({ preferences, revision: 4 });
    expect(fetchMock).toHaveBeenLastCalledWith('/nextris-api/viewer/preferences', expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({ preferences, revision: 3 }),
      headers: expect.objectContaining({ Authorization: 'Bearer staff-token' }),
    }));
  });

  it('uses defaults when the authenticated user has no saved preferences', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      success: true, data: { preferences: null, revision: 0 },
    }) }));
    expect(await loadViewerPreferences(new AbortController().signal)).toEqual({
      preferences: defaultViewerPreferences(), revision: 0,
    });
  });

  it('reports save conflicts without silently saving locally', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false, status: 409, json: async () => ({ message: 'Preferencias modificadas' }),
    }));
    await expect(saveViewerPreferences(defaultViewerPreferences(), 2, new AbortController().signal))
      .rejects.toMatchObject({ status: 409, message: 'Preferencias modificadas' });
  });

  it('allows explicit import of previous browser preferences without changing the defaults', () => {
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) =>
      key === 'nextviewer.keyboardShortcuts.v1' ? '{"nextSeries":["G"]}' : null,
    } });
    expect(readLegacyViewerPreferences()?.shortcuts.nextSeries).toEqual(['G']);
    expect(defaultViewerPreferences().shortcuts.nextSeries).toEqual(['PageDown', 'N']);
  });
});
