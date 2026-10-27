import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hasClinicalAccess, setShareAccess } from './auth';
import { getOrRefreshTokenHandoff, storeTokenHandoff, exchangeHandoffCode } from './tokenHandoff';

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));
vi.mock('./runtimeConfig', () => ({ getRuntimeConfig: () => ({}) }));
vi.mock('oidc-client-ts', () => ({
  UserManager: class { getUser = getUser; },
  WebStorageStateStore: class {},
}));

describe('clinical access identity', () => {
  beforeEach(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal('window', { sessionStorage: {
      getItem: (key: string) => storage.get(key) || null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    } });
    getUser.mockResolvedValue({ expired: false });
    setShareAccess(false);
  });
  afterEach(() => vi.unstubAllGlobals());

  function session(clinicalAccess?: boolean, expiresAt = Date.now() / 1000 + 300) {
    storeTokenHandoff({ accessToken: 'dicom', studyInstanceUID: '1.2.3', authorizedParty: 'nextris-handoff',
      expiresAt, clinicalAccess, personalizationAccessToken: 'viewer', personalizationExpiresAt: Date.now() / 1000 + 28800 });
  }

  it('allows explicit staff and denies patients and legacy sessions even with an OIDC user', async () => {
    session(true);
    expect(await hasClinicalAccess()).toBe(true);
    session(false);
    expect(await hasClinicalAccess()).toBe(false);
    session();
    expect(await hasClinicalAccess()).toBe(false);
  });

  it('allows authenticated direct OIDC access and always denies shared access', async () => {
    expect(await hasClinicalAccess()).toBe(true);
    getUser.mockResolvedValue(null);
    expect(await hasClinicalAccess()).toBe(false);
    session(true);
    setShareAccess(true);
    expect(await hasClinicalAccess()).toBe(false);
  });

  it('reads the explicit exchange flag and fails closed when absent', async () => {
    const data = { dicomAccessToken: 'dicom', viewerAccessToken: 'viewer', clinicalAccess: true };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data }) }));
    expect((await exchangeHandoffCode('code', '1.2.3')).clinicalAccess).toBe(true);
    delete (data as Partial<typeof data>).clinicalAccess;
    expect((await exchangeHandoffCode('code', '1.2.3')).clinicalAccess).toBe(false);
  });

  it.each([true, false, undefined])('preserves clinical access %s during DICOM token refresh', async clinical => {
    session(clinical, Date.now() / 1000 - 1);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data: { dicomAccessToken: 'refreshed' } }) }));
    const refreshed = await getOrRefreshTokenHandoff('1.2.3');
    expect(refreshed?.accessToken).toBe('refreshed');
    expect(refreshed?.clinicalAccess).toBe(clinical);
    expect(await hasClinicalAccess()).toBe(clinical === true);
  });
});
