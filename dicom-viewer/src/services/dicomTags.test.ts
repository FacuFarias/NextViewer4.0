import { describe, expect, it } from 'vitest';
import { filterDicomTags, flattenDicomTags } from './dicomTags';
import type { DicomDataset } from '../types/dicomTags';

const dataset: DicomDataset = {
  '00100010': { vr: 'PN', Value: [{ Alphabetic: 'PRUEBA^TÉCNICO', Ideographic: '別名' }] },
  '00324000': { vr: 'LT', Value: ['Posición difícil\nSin contraste <script>test</script>'] },
  '00191010': { vr: 'LO', Value: ['Nota privada'] },
  '00080008': { vr: 'CS', Value: ['ORIGINAL', 'PRIMARY'] },
  '00080050': { vr: 'SH' },
  '00400275': { vr: 'SQ', Value: [
    { '00401400': { vr: 'LT', Value: ['Primer elemento'] } },
    { '00401400': { vr: 'LT', Value: ['Segundo elemento'] }, '00081110': { vr: 'SQ', Value: [
      { '00081155': { vr: 'UI', Value: ['1.2.3'] } },
    ] } },
  ] },
  '7FE00010': { vr: 'OW', BulkDataURI: '/pixels' },
  '00663023': { vr: 'OW', InlineBinary: 'AQI=' },
};

describe('complete DICOM tag inspection', () => {
  it('retains standard, private, empty and multivalued tags without interpreting text', () => {
    const rows = flattenDicomTags(dataset);
    expect(rows.find(row => row.tag === '(0010,0010)')).toMatchObject({ name: 'PatientName', value: 'PRUEBA^TÉCNICO=別名' });
    expect(rows.find(row => row.tag === '(0032,4000)')?.value).toContain('<script>test</script>');
    expect(rows.find(row => row.tag === '(0019,1010)')).toMatchObject({ name: 'Tag privado', value: 'Nota privada' });
    expect(rows.find(row => row.tag === '(0008,0050)')?.value).toBe('Sin valor');
    expect(rows.find(row => row.tag === '(0008,0008)')?.value).toBe('ORIGINAL \\ PRIMARY');
  });

  it('includes every sequence item and its nested path with unique row keys', () => {
    const rows = flattenDicomTags(dataset);
    expect(rows.find(row => row.tag === '(0040,0275)')?.value).toBe('2 elementos');
    expect(rows.filter(row => row.tag === '(0040,1400)').map(row => row.value)).toEqual(['Primer elemento', 'Segundo elemento']);
    expect(rows.find(row => row.tag === '(0008,1155)')).toMatchObject({
      depth: 2, path: '(0040,0275) [2] / (0008,1110) [1] / (0008,1155)', value: '1.2.3',
    });
    expect(new Set(rows.map(row => row.path)).size).toBe(rows.length);
  });

  it('describes binary attributes without exposing the payload or following URIs', () => {
    const rows = flattenDicomTags(dataset);
    expect(rows.find(row => row.tag === '(7FE0,0010)')?.value).toBe('Datos binarios externos (BulkDataURI)');
    expect(rows.find(row => row.tag === '(0066,3023)')?.value).toBe('Datos binarios (2 bytes)');
  });

  it('searches names, values and tags with or without punctuation and accents', () => {
    const rows = flattenDicomTags(dataset);
    for (const query of ['00324000', '(0032,4000)', '0032,4000', 'studycomments', 'posicion dificil']) {
      expect(filterDicomTags(rows, query).some(row => row.tag === '(0032,4000)')).toBe(true);
    }
    expect(filterDicomTags(rows, 'Segundo elemento')).toHaveLength(1);
    expect(filterDicomTags(rows, 'nada-coincide')).toEqual([]);
    expect(filterDicomTags(rows, '  ')).toBe(rows);
    expect(flattenDicomTags({})).toEqual([]);
  });
});
