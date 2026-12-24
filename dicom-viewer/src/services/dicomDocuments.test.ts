import { describe, expect, it, vi } from 'vitest';
import { data as dcmjsData } from 'dcmjs';
import { extractEncapsulatedPdf, structuredReportText } from './dicomDocuments';

vi.mock('./dicomWeb', () => ({ dicomWebService: {} }));

describe('DICOM document reader', () => {
  it('extracts an encapsulated PDF from a DICOM Part 10 file', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.4\n%%EOF\n');
    const buffer = dcmjsData.datasetToDict({
      SOPClassUID: '1.2.840.10008.5.1.4.1.1.104.1',
      SOPInstanceUID: '1.2.3.4.5',
      MIMETypeOfEncapsulatedDocument: 'application/pdf',
      EncapsulatedDocument: pdf.buffer,
      _meta: { TransferSyntaxUID: { Value: ['1.2.840.10008.1.2.1'] } },
    }).write();
    const extracted = extractEncapsulatedPdf(buffer);
    expect(extracted.type).toBe('application/pdf');
    expect(await extracted.text()).toContain('%PDF-1.4');
  });

  it('renders structured content as text and retains nested measurement labels', () => {
    const text = structuredReportText({
      '0040A730': { vr: 'SQ', Value: [
        { '0040A043': { vr: 'SQ', Value: [{ '00080104': { vr: 'LO', Value: ['Hallazgos'] } }] },
          '0040A160': { vr: 'UT', Value: ['Texto sintético'] },
          '0040A730': { vr: 'SQ', Value: [{ '0040A300': { vr: 'SQ', Value: [
            { '0040A30A': { vr: 'DS', Value: [12] }, '004008EA': { vr: 'SQ', Value: [
              { '00080104': { vr: 'LO', Value: ['mm'] } },
            ] } },
          ] } }] } },
      ] },
    });
    expect(text).toContain('Hallazgos — Texto sintético');
    expect(text).toContain('12 mm');
  });
});
