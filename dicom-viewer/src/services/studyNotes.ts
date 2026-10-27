import type { DicomStudy } from '../types/dicom';

export function normalizeStudyNotes(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.replace(/\0/g, '').replace(/\r\n?/g, '\n').trim() || undefined;
}

export function getViewportStudyNotes(
  study: DicomStudy | null | undefined,
  instanceNotes: Record<string, string>,
  slot: number,
  isMpr: boolean,
  clinicalAccess: boolean,
  shareAccess: boolean,
  instanceHistory?: string,
): string | undefined {
  if (!study || !clinicalAccess || shareAccess || (slot !== 0 && !isMpr)) return undefined;
  return normalizeStudyNotes(instanceHistory) || normalizeStudyNotes(study.additionalPatientHistory) || instanceNotes[study.studyInstanceUID];
}
