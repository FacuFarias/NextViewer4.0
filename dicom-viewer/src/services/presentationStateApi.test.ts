import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPersonalizationAccessToken } from './tokenHandoff';
import { deleteOwnedPresentationState, getPresentationStateMetadata, storeOwnedPresentationState } from './presentationStateApi';

vi.mock('./tokenHandoff', () => ({ getPersonalizationAccessToken: vi.fn(() => 'signed-nextris-session') }));

describe('authenticated PR ownership API', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.mocked(getPersonalizationAccessToken).mockReturnValue('signed-nextris-session'); });

  it('sends DICOM to NextRIS with the user session, and returns the server author', async () => {
    const metadata = { sopInstanceUID: '1.2.3.4', authorName: 'Alice', canDelete: true, deleted: false };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, data: metadata })));
    vi.stubGlobal('fetch', fetchMock);
    const blob = new Blob(['synthetic-pr'], { type: 'application/dicom' });
    expect(await storeOwnedPresentationState('1.2.3', blob)).toEqual(metadata);
    expect(fetchMock).toHaveBeenCalledWith('/nextris-api/viewer/presentation-states/1.2.3', expect.objectContaining({
      method: 'POST', body: blob, headers: { Authorization: 'Bearer signed-nextris-session', 'Content-Type': 'application/dicom' },
    }));
  });

  it('deletes only the requested SOP and propagates denied permission', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: false, message: 'Solo puede eliminar sus propios PR' }), { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(deleteOwnedPresentationState('1.2.3', '1.2.3.4')).rejects.toThrow('Solo puede eliminar sus propios PR');
    expect(fetchMock.mock.calls[0][0]).toBe('/nextris-api/viewer/presentation-states/1.2.3/1.2.3.4');
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
  });

  it('does not send anonymous writes or metadata requests', async () => {
    vi.mocked(getPersonalizationAccessToken).mockReturnValue(null);
    const fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock);
    expect(await getPresentationStateMetadata('1.2.3')).toEqual([]);
    await expect(storeOwnedPresentationState('1.2.3', new Blob())).rejects.toThrow('NextRIS');
    await expect(deleteOwnedPresentationState('1.2.3', '1.2.3.4')).rejects.toThrow('NextRIS');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
