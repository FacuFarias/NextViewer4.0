import { describe, expect, it } from 'vitest';
import { formatPatientAge } from './patientAge';

describe('patient age at examination', () => {
  it.each([['047Y', '47 años'], ['001Y', '1 año'], ['006M', '6 meses'], ['002W', '2 semanas'], ['001D', '1 día'], ['000D', '0 días']])(
    'formats DICOM age %s', (raw, formatted) => expect(formatPatientAge(raw, '20000101', '20260101')).toBe(formatted)
  );
  it('uses the study date rather than today for current and prior images', () => {
    expect(formatPatientAge(undefined, '19801022', '20261021')).toBe('45 años');
    expect(formatPatientAge(undefined, '19801022', '20261022')).toBe('46 años');
    expect(formatPatientAge(undefined, '19801022', '20101021')).toBe('29 años');
  });
  it('handles infants, leap days and missing or invalid dates', () => {
    expect(formatPatientAge(undefined, '20260101', '20260701')).toBe('6 meses');
    expect(formatPatientAge(undefined, '20260225', '20260302')).toBe('5 días');
    expect(formatPatientAge(undefined, '20240229', '20250228')).toBe('11 meses');
    expect(formatPatientAge(undefined, '20250229', '20260302')).toBe('N/D');
    expect(formatPatientAge(undefined, '20260101', '20250101')).toBe('N/D');
    expect(formatPatientAge()).toBe('N/D');
  });
});
