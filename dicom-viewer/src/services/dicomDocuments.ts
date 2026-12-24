import dicomParser from 'dicom-parser';
import { dicomWebService } from './dicomWeb';
import type { DicomDataset } from '../types/dicomTags';
import type { DicomSeries, DicomInstance } from '../types/dicom';

const ENCAPSULATED_PDF = '1.2.840.10008.5.1.4.1.1.104.1';

export interface DicomDocument {
  series: DicomSeries;
  instance: DicomInstance;
  kind: 'pdf' | 'sr' | 'dicom';
}

export async function listDicomDocuments(studyUID: string, signal: AbortSignal): Promise<DicomDocument[]> {
  const series = await dicomWebService.getStudySeries(studyUID);
  signal.throwIfAborted();
  // Documents are represented as separate DICOM series and never loaded into image stacks.
  const documents = await Promise.all(series.filter(item => ['SR', 'DOC', 'KO'].includes(item.modality.toUpperCase()))
    .map(async item => {
      const instances = await dicomWebService.getSeriesInstances(studyUID, item.seriesInstanceUID, signal);
      return instances.map((instance): DicomDocument => ({
        series: item, instance,
        kind: instance.sopClassUID === ENCAPSULATED_PDF ? 'pdf'
          : instance.sopClassUID?.startsWith('1.2.840.10008.5.1.4.1.1.88.') || item.modality === 'SR' ? 'sr' : 'dicom',
      }));
    }));
  return documents.flat();
}

function value(dataset: DicomDataset, tag: string): unknown {
  return dataset[tag]?.Value?.[0];
}

function stringValue(dataset: DicomDataset, tag: string): string {
  const result = value(dataset, tag);
  return typeof result === 'object' && result !== null && 'Alphabetic' in result
    ? String(result.Alphabetic) : result == null ? '' : String(result);
}

function sequence(dataset: DicomDataset, tag: string): DicomDataset[] {
  return (dataset[tag]?.Value || []).filter((entry): entry is DicomDataset => Boolean(entry && typeof entry === 'object' && !Array.isArray(entry)));
}

function codeMeaning(dataset: DicomDataset, tag: string): string {
  const code = sequence(dataset, tag)[0];
  return code ? stringValue(code, '00080104') || stringValue(code, '00080100') : '';
}

/** Render structured report content as text; no markup or links from a DICOM dataset are executed. */
export function structuredReportText(dataset: DicomDataset): string {
  const lines: string[] = [];
  const walk = (item: DicomDataset, depth: number) => {
    if (depth > 50) return;
    const concept = codeMeaning(item, '0040A043');
    const measured = sequence(item, '0040A300')[0];
    const numeric = measured && [stringValue(measured, '0040A30A'), codeMeaning(measured, '004008EA')].filter(Boolean).join(' ');
    const content = stringValue(item, '0040A160') || codeMeaning(item, '0040A168') || numeric ||
      ['0040A120', '0040A121', '0040A122', '0040A123', '0040A124'].map(tag => stringValue(item, tag)).find(Boolean) || '';
    const referencedImage = sequence(item, '00081199')[0];
    const text = [concept, content || (referencedImage ? stringValue(referencedImage, '00081155') : '')].filter(Boolean).join(' — ');
    if (text) lines.push(`${'  '.repeat(depth)}${text}`);
    sequence(item, '0040A730').forEach(child => walk(child, depth + 1));
  };
  walk(dataset, 0);
  return lines.join('\n');
}

export function extractEncapsulatedPdf(buffer: ArrayBuffer): Blob {
  const bytes = new Uint8Array(buffer);
  const dataset = dicomParser.parseDicom(bytes);
  const element = dataset.elements.x00420011;
  if (!element || dataset.string('x00080016') !== ENCAPSULATED_PDF) throw new Error('La instancia no contiene un PDF DICOM.');
  const pdf = bytes.slice(element.dataOffset, element.dataOffset + element.length);
  if (new TextDecoder().decode(pdf.subarray(0, 5)) !== '%PDF-') throw new Error('El documento encapsulado no es un PDF válido.');
  return new Blob([pdf], { type: 'application/pdf' });
}
