import { afterEach, expect, it, vi } from 'vitest';
import { saveAs } from 'file-saver';
import JSZip from 'jszip';
import type { DicomStudy } from '../types/dicom';
import { dicomWebService } from './dicomWeb';
import { downloadStudyAsZip } from './download';

vi.mock('file-saver', () => ({ saveAs: vi.fn() }));
vi.mock('./runtimeConfig', () => ({
  getRuntimeConfig: () => ({ dicomWebRoot: '/rs', wadoUriRoot: '/wado' }),
}));

const study: DicomStudy = {
  studyInstanceUID: '1.2.3',
  patientName: 'Paciente sintético',
  patientID: 'test',
  studyDate: '',
  studyDescription: '',
  modality: 'CT',
  series: [{
    seriesInstanceUID: '1.2.3.1', seriesNumber: 1, seriesDescription: 'Visible', modality: 'CT', instances: [],
  }],
};

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('downloads a single archive with every series even when the viewer only has one', async () => {
  const files = ['visible/1.dcm', 'unselected/2.dcm', 'structured-report/3.dcm'];
  const archive = new JSZip();
  files.forEach(path => archive.file(path, 'synthetic DICOM'));
  const response = new Response(await archive.generateAsync({ type: 'blob' }));
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(dicomWebService, 'getRequestHeaders').mockImplementation(async Accept => ({
    Accept, Authorization: 'Bearer test',
  }));

  await downloadStudyAsZip(study);

  expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/rs/studies/1.2.3?accept=application%2Fzip', {
    cache: 'no-store', headers: { Accept: 'application/zip', Authorization: 'Bearer test' },
  });
  const [saved, filename] = vi.mocked(saveAs).mock.calls[0];
  expect(filename).toBe('Paciente_sint_tico_1.2.3.zip');
  expect(saved).toBeInstanceOf(Blob);
  const savedArchive = await JSZip.loadAsync(await (saved as Blob).arrayBuffer());
  expect(Object.values(savedArchive.files).filter(file => !file.dir).map(file => file.name)).toEqual(files);
});

it.each([
  { status: 403, error: 'HTTP 403' },
  { status: 200, error: 'no devolvió un archivo ZIP' },
])('does not save an archive for an invalid PACS response (HTTP $status)', async ({ status, error }) => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Error</html>', { status })));
  vi.spyOn(dicomWebService, 'getRequestHeaders').mockResolvedValue({});

  await expect(downloadStudyAsZip(study)).rejects.toThrow(error);
  expect(saveAs).not.toHaveBeenCalled();
});
