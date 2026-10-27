import { describe, expect, it } from 'vitest';
import type { DicomInstance, DicomSeries } from '../types/dicom';
import {
  createViewportLink, getLinkedImageIndex, reconcileViewportLinks, shouldAutoLinkSeries, viewportLinkKey,
  type LinkableViewport,
} from './viewportLinks';

const instance = (z: number): DicomInstance => ({
  sopInstanceUID: `1.2.3.${z}`, instanceNumber: z, rows: 64, columns: 64, bitsAllocated: 16,
  photometricInterpretation: 'MONOCHROME2', frameOfReferenceUID: '1.2.99',
  imagePositionPatient: [0, 0, z], imageOrientationPatient: [1, 0, 0, 0, 1, 0],
});
const series = (uid: string, positions = [0, 5, 10], overrides: Partial<DicomSeries> = {}): DicomSeries => ({
  studyInstanceUID: '1.2', seriesInstanceUID: uid, seriesNumber: 1, seriesDescription: 'T2', modality: 'MR',
  bodyPartExamined: 'KNEE', laterality: 'R', instances: positions.map(instance), ...overrides,
});
const viewport = (id: string, value: DicomSeries): LinkableViewport => ({ id, slot: Number(id), series: value, isLoaded: true });

describe('automatic MRI scroll pairs', () => {
  it('links different sequences with the same anatomy and shared physical coordinates', () => {
    expect(shouldAutoLinkSeries(series('1'), series('2', [10, 5, 0], { seriesDescription: 'T1' }))).toBe(true);
  });
  it('uses shared geometry when Body Part Examined is missing', () => {
    expect(shouldAutoLinkSeries(series('1', undefined, { bodyPartExamined: undefined }), series('2'))).toBe(true);
  });
  it('does not auto-link other modalities, studies, body parts, sides or the same series', () => {
    for (const overrides of [
      { modality: 'CT' }, { studyInstanceUID: '9.9' }, { bodyPartExamined: 'BRAIN' }, { laterality: 'L' }, { seriesInstanceUID: '1' },
    ]) expect(shouldAutoLinkSeries(series('1'), series('2', undefined, overrides))).toBe(false);
  });
  it('rejects unrelated reference frames, perpendicular planes and nonoverlapping anatomy', () => {
    expect(shouldAutoLinkSeries(series('1'), series('2', [50, 55, 60]))).toBe(false);
    expect(shouldAutoLinkSeries(series('1'), series('2', undefined, {
      instances: [0, 5, 10].map(z => ({ ...instance(z), frameOfReferenceUID: '9.9' })),
    }))).toBe(false);
    expect(shouldAutoLinkSeries(series('1'), series('2', undefined, {
      instances: [0, 5, 10].map(x => ({ ...instance(x), imagePositionPatient: [x, 0, 0], imageOrientationPatient: [0, 1, 0, 0, 0, 1] })),
    }))).toBe(false);
  });
  it('does not infer slice alignment from missing geometry, multiframe or repeated temporal positions', () => {
    for (const instances of [
      [instance(0), instance(0)],
      [instance(0), { ...instance(5), imagePositionPatient: undefined }],
      [instance(0), { ...instance(5), numberOfFrames: 10 }],
    ]) expect(shouldAutoLinkSeries(series('1'), series('2', undefined, { instances }))).toBe(false);
  });
});

describe('linked slice selection', () => {
  it('matches physical positions across reversed ordering and different slice counts', () => {
    expect(getLinkedImageIndex(series('1', [0, 2, 4, 6, 8, 10]), 4, series('2', [10, 5, 0]), 0)).toBe(0);
    expect(getLinkedImageIndex(series('1'), 0, series('2', [10, 5, 0]), 0)).toBe(2);
    expect(getLinkedImageIndex(series('1'), 1, series('2', [0, 2, 4, 6, 8, 10]), 0)).toBe(2);
  });
  it('keeps a manually chosen index offset without shared coordinates and clamps at stack boundaries', () => {
    const target = series('2', undefined, { instances: [0, 5, 10].map(z => ({ ...instance(z), frameOfReferenceUID: '9.9' })) });
    expect(getLinkedImageIndex(series('1'), 1, target, 2)).toBe(2);
    expect(getLinkedImageIndex(series('1'), 1, target, 100)).toBe(2);
    expect(getLinkedImageIndex(series('1'), 1, target, -5)).toBe(0);
  });
});

describe('link lifecycle', () => {
  it('builds independent pairs for larger grids and preserves a manual unlink', () => {
    const viewports = ['1', '2', '3', '4'].map(id => viewport(id, series(id)));
    const links = reconcileViewportLinks(viewports, [], new Set());
    expect(links.map(link => [link.leftId, link.rightId])).toEqual([['1', '2'], ['3', '4']]);
    expect(reconcileViewportLinks(viewports.slice(0, 2), [], new Set([viewportLinkKey(links[0])]))).toEqual([]);
  });
  it('keeps manual cross-study pairs and removes them when the series is replaced', () => {
    const left = viewport('1', series('1')), right = viewport('2', series('2', undefined, { studyInstanceUID: '9.9' }));
    const manual = createViewportLink(left, right, false);
    expect(reconcileViewportLinks([left, right], [manual], new Set())).toEqual([manual]);
    expect(reconcileViewportLinks([left, viewport('2', series('3', undefined, { modality: 'CT' }))], [manual], new Set())).toEqual([]);
  });
  it('waits for image metadata before creating automatic links', () => {
    const left = viewport('1', series('1')), right = viewport('2', series('2'));
    expect(reconcileViewportLinks([left, { ...right, isLoaded: false }], [], new Set())).toEqual([]);
  });
});
