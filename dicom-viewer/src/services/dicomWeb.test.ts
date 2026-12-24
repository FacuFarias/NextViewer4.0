import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RuntimeConfig } from '../types/runtimeConfig';
import { resolveDicomWebConfig } from './dicomSource';
import DicomWebService, { parseDicomInstanceMetadata } from './dicomWeb';
import { buildPresentationStateDataset, serializePresentationState } from './presentationState';
import { getPresentationStateMetadata } from './presentationStateApi';
vi.mock('./presentationStateApi', () => ({ getPresentationStateMetadata: vi.fn(async () => []), storeOwnedPresentationState: vi.fn() }));

vi.mock('./runtimeConfig', () => ({
  getRuntimeConfig: () => ({ dicomWebRoot: '/rs', wadoUriRoot: '/wado' }),
}));

const runtime: RuntimeConfig = {
  dicomWebRoot: '/staff/rs',
  wadoUriRoot: '/staff/wado',
  keycloakAuthority: 'https://identity.invalid/realms/clinical',
  keycloakClientId: 'viewer',
  tokenHandoffClientIds: 'dcm4chee-arc-ui,viewer',
  oidcRedirectUri: 'https://viewer.invalid/callback',
  oidcPostLogoutRedirectUri: 'https://viewer.invalid/',
  shareGatewayRoot: 'https://share.invalid/restricted/',
};

describe('Presentation State reload', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reloads saved graphics from a binary WADO-RS multipart response', async () => {
    const { dataset } = buildPresentationStateDataset({ studyInstanceUID: '1.2.3', series: [] } as any,
      { sopInstanceUID: '1.2.3.4', sopClassUID: '1.2.840.10008.5.1.4.1.1.1', rows: 128, columns: 128, photometricInterpretation: 'MONOCHROME2' } as any,
      { windowWidth: 256, windowCenter: 128 }, false,
      [{ type: 'POLYLINE', points: [11, 21, 31, 41] }]);
    const dicom = serializePresentationState(dataset);
    const mime = new Blob(['--test-boundary\r\nContent-Type: application/dicom\r\n\r\n', dicom, '\r\n--test-boundary--\r\n']);
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify([{ '0020000E': { Value: ['1.2.3.5'] } }])))
      .mockResolvedValueOnce(new Response(JSON.stringify([{ '00080018': { Value: [dataset.SOPInstanceUID] } }])))
      .mockResolvedValueOnce(new Response(mime, { headers: { 'Content-Type': 'multipart/related; type="application/dicom"; boundary="test-boundary"' } }));
    vi.stubGlobal('fetch', fetchMock);
    const service = new DicomWebService({ baseUrl: '/rs', wadoUrl: '/wado' });
    vi.spyOn(service, 'getRequestHeaders').mockImplementation(async Accept => ({ Accept }));
    const states = await service.getPresentationStates('1.2.3');
    expect(states).toHaveLength(1);
    expect(states[0].referencedSopInstanceUID).toBe('1.2.3.4');
    expect(states[0].graphics[0].points).toEqual([11, 21, 31, 41]);
    expect(states[0].authorName).toBe('Autor no registrado');
    expect(states[0].canDelete).toBe(false);
    expect(await states[0].blob!.arrayBuffer()).toEqual(await dicom.arrayBuffer());
    for (const status of [{}, { deleted: true }, { pending: true }, { superseded: true }]) {
      const hidden = status.deleted || status.pending || status.superseded;
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify([{ '0020000E': { Value: ['1.2.3.5'] } }])))
        .mockResolvedValueOnce(new Response(JSON.stringify([{ '00080018': { Value: [dataset.SOPInstanceUID] } }])));
      if (!hidden) fetchMock.mockResolvedValueOnce(new Response(mime, { headers: { 'Content-Type': 'multipart/related; boundary=test-boundary' } }));
      vi.mocked(getPresentationStateMetadata).mockResolvedValueOnce([{
        sopInstanceUID: dataset.SOPInstanceUID, authorName: 'Alice', canDelete: true, canUpdate: true, deleted: false, ...status,
      }]);
      const reloaded = await service.getPresentationStates('1.2.3');
      expect(reloaded).toHaveLength(hidden ? 0 : 1);
      if (!hidden) expect(reloaded[0]).toMatchObject({ authorName: 'Alice', canDelete: true, canUpdate: true });
    }
  });
});

describe('DICOMweb source selection', () => {
  it('uses the protected staff endpoints without a share token', () => {
    expect(resolveDicomWebConfig(runtime, {})).toEqual({
      baseUrl: '/staff/rs',
      wadoUrl: '/staff/wado',
    });
  });

  it('uses the restricted NextRIS gateway for patient links', () => {
    expect(resolveDicomWebConfig(runtime, { shareToken: 'patient.token-1' })).toEqual({
      baseUrl: 'https://share.invalid/restricted/patient.token-1/dcm4chee-arc/aets/DCM4CHEE/rs',
      wadoUrl: 'https://share.invalid/restricted/patient.token-1/dcm4chee-arc/aets/DCM4CHEE/wado',
    });
  });
});

describe('study search metadata', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('requests and retains Patient Age and Series Description for overlays', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => [{
      '0020000D': { Value: ['1.2.3'] }, '00101010': { Value: ['047Y'] },
      '00200011': { Value: [7] }, '0008103E': { Value: ['T2 AXIAL'] },
    }] });
    vi.stubGlobal('fetch', fetchMock);
    const service = new DicomWebService({ baseUrl: '/rs', wadoUrl: '/wado' });
    vi.spyOn(service, 'getRequestHeaders').mockResolvedValue({});
    expect((await service.searchStudies())[0].patientAge).toBe('047Y');
    const images = await service.getSeriesInstances('1.2.3', '1.2.3.4');
    expect(images[0]).toMatchObject({ patientAge: '047Y', seriesNumber: 7, seriesDescription: 'T2 AXIAL' });
    expect(new URL(fetchMock.mock.calls[0][0], 'https://viewer.invalid').searchParams.getAll('includefield')).toContain('00101010');
    expect(new URL(fetchMock.mock.calls[1][0], 'https://viewer.invalid').searchParams.getAll('includefield')).toEqual(expect.arrayContaining(['00101010', '0008103E']));
  });

  it('requests Additional Patient History and preserves its text in study and instance metadata', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => [{
      '0020000D': { Value: ['1.2.3'] },
      '001021B0': { vr: 'LT', Value: [' Técnico: dolor\r\nNo tolera decúbito. '] },
      '00324000': { vr: 'LT', Value: ['Este campo no debe usarse como nota del técnico'] },
    }] });
    vi.stubGlobal('fetch', fetchMock);
    const service = new DicomWebService({ baseUrl: '/rs', wadoUrl: '/wado' });
    vi.spyOn(service, 'getRequestHeaders').mockResolvedValue({ Accept: 'application/dicom+json' });
    const studies = await service.searchStudies();
    expect(new URL(fetchMock.mock.calls[0][0], 'https://viewer.invalid').searchParams.getAll('includefield')).toContain('001021B0');
    expect(studies[0].additionalPatientHistory).toBe('Técnico: dolor\nNo tolera decúbito.');
    const instances = await service.getSeriesInstances('1.2.3', '1.2.3.4');
    expect(new URL(fetchMock.mock.calls[1][0], 'https://viewer.invalid').searchParams.getAll('includefield')).toContain('001021B0');
    expect(instances[0].additionalPatientHistory).toBe(studies[0].additionalPatientHistory);
    expect(parseDicomInstanceMetadata({ '001021B0': { Value: ['Comentario WADO'] } }).additionalPatientHistory).toBe('Comentario WADO');
    expect(parseDicomInstanceMetadata({}).additionalPatientHistory).toBeUndefined();
    expect(parseDicomInstanceMetadata({ '001021B0': { Value: ['  '] } }).additionalPatientHistory).toBeUndefined();
    expect(parseDicomInstanceMetadata({ '00324000': { Value: ['Comentario anterior'] } }).additionalPatientHistory).toBeUndefined();
  });

  it('requests Study Description and reads it from DICOM tag 0008,1030', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{
        '0020000D': { Value: ['1.2.3'] },
        '00100020': { Value: ['patient-1'] },
        '00081030': { Value: ['Tórax PA y lateral'] },
      }],
    });
    vi.stubGlobal('fetch', fetchMock);
    const service = new DicomWebService({ baseUrl: '/rs', wadoUrl: '/wado' });
    vi.spyOn(service, 'getRequestHeaders').mockResolvedValue({ Accept: 'application/dicom+json' });

    const studies = await service.searchStudies({ PatientID: 'patient-1' });
    const requestedUrl = new URL(fetchMock.mock.calls[0][0], 'https://viewer.invalid');

    expect(requestedUrl.searchParams.getAll('includefield')).toContain('00081030');
    expect(studies[0].studyDescription).toBe('Tórax PA y lateral');
  });
});

describe('raw instance metadata', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('retains all nested and private attributes and forwards cancellation and authentication', async () => {
    const dataset = {
      '00191010': { vr: 'LO', Value: ['Privado'] },
      '00400275': { vr: 'SQ', Value: [{ '00401400': { vr: 'LT', Value: ['Nota'] } }] },
    };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => [dataset] });
    vi.stubGlobal('fetch', fetchMock);
    const service = new DicomWebService({ baseUrl: '/rs', wadoUrl: '/wado' });
    vi.spyOn(service, 'getRequestHeaders').mockResolvedValue({ Authorization: 'Bearer test', Accept: 'application/dicom+json' });
    const controller = new AbortController();
    expect(await service.getRawInstanceMetadata('1.2.3', '1.2.3.4', '1.2.3.4.5', controller.signal)).toEqual(dataset);
    expect(fetchMock).toHaveBeenCalledWith('/rs/studies/1.2.3/series/1.2.3.4/instances/1.2.3.4.5/metadata', {
      signal: controller.signal, cache: 'no-store', headers: { Authorization: 'Bearer test', Accept: 'application/dicom+json' },
    });
  });

  it('accepts a single dataset object and rejects missing metadata', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ '00080060': { vr: 'CS', Value: ['CT'] } }) });
    vi.stubGlobal('fetch', fetchMock);
    const service = new DicomWebService({ baseUrl: '/rs', wadoUrl: '/wado' });
    vi.spyOn(service, 'getRequestHeaders').mockResolvedValue({});
    expect(await service.getRawInstanceMetadata('1', '2', '3')).toHaveProperty('00080060');
    fetchMock.mockResolvedValue({ ok: true, json: async () => [] });
    await expect(service.getRawInstanceMetadata('1', '2', '3')).rejects.toThrow('No se recibieron');
    fetchMock.mockResolvedValue({ ok: false, status: 403, statusText: 'Forbidden' });
    await expect(service.getRawInstanceMetadata('1', '2', '3')).rejects.toThrow('403');
  });
});
