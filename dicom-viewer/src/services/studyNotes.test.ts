import { describe, expect, it } from 'vitest';
import type { DicomStudy } from '../types/dicom';
import { getViewportStudyNotes, normalizeStudyNotes } from './studyNotes';

const study = { studyInstanceUID: '1.2.3', additionalPatientHistory: 'Nota del estudio' } as DicomStudy;
const fallback = { '1.2.3': 'Nota de instancia', '1.2.4': 'Nota del previo' };

describe('clinical study notes', () => {
  it('normalizes padding without losing accents, paragraphs or literal markup', () => {
    expect(normalizeStudyNotes('  Técnico: posición difícil\r\nSegunda línea\0 '))
      .toBe('Técnico: posición difícil\nSegunda línea');
    expect(normalizeStudyNotes('<script>test</script>')).toBe('<script>test</script>');
    for (const value of [undefined, null, '', ' \r\n\0 ', 123]) {
      expect(normalizeStudyNotes(value)).toBeUndefined();
    }
  });

  it('prefers study metadata and falls back only within the displayed study', () => {
    expect(getViewportStudyNotes(study, fallback, 0, false, true, false, 'Texto de la imagen activa')).toBe('Texto de la imagen activa');
    expect(getViewportStudyNotes(study, fallback, 0, false, true, false)).toBe('Nota del estudio');
    expect(getViewportStudyNotes({ ...study, additionalPatientHistory: ' ' }, fallback, 0, false, true, false)).toBe('Nota de instancia');
    expect(getViewportStudyNotes({ ...study, studyInstanceUID: '1.2.4', additionalPatientHistory: undefined }, fallback, 0, false, true, false)).toBe('Nota del previo');
    expect(getViewportStudyNotes({ ...study, studyInstanceUID: '9.9', additionalPatientHistory: undefined }, fallback, 0, false, true, false)).toBeUndefined();
  });

  it('restricts notes to viewport one or the primary MPR stack and clinical access', () => {
    expect(getViewportStudyNotes(study, fallback, 1, false, true, false)).toBeUndefined();
    expect(getViewportStudyNotes(study, fallback, 1, true, true, false)).toBe('Nota del estudio');
    expect(getViewportStudyNotes(study, fallback, 0, false, false, false)).toBeUndefined();
    expect(getViewportStudyNotes(study, fallback, 0, false, true, true)).toBeUndefined();
    expect(getViewportStudyNotes(null, fallback, 0, false, true, false)).toBeUndefined();
  });
});
