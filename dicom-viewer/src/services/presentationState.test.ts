import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DicomInstance, DicomStudy } from '../types/dicom';
import { buildPresentationStateDataset, parsePresentationState, presentationGraphicForAnnotation, restorePresentationGraphic, serializePresentationState } from './presentationState';

const study: DicomStudy = {
  studyInstanceUID: '1.2.3.4', patientName: 'TEST^PATIENT', patientID: 'P1',
  studyDate: '20260101', studyDescription: 'Test', modality: 'MR', series: [],
};
const instance: DicomInstance = {
  sopInstanceUID: '1.2.3.4.5', sopClassUID: '1.2.840.10008.5.1.4.1.1.4', instanceNumber: 1,
  rows: 128, columns: 256, bitsAllocated: 16, photometricInterpretation: 'MONOCHROME2',
  frameNumber: 1,
};

describe('GSPS serialization', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('restores a saved distance as a renderable Length annotation in a new viewport', async () => {
    const viewport = { getImageData: () => ({ imageData: {
      worldToIndex: (p: number[]) => p, indexToWorld: (p: number[]) => p,
    } }), getCurrentImageId: () => 'new-session:image', getCamera: () => ({ viewPlaneNormal: [0, 0, 1], viewUp: [0, -1, 0] }) };
    const { dataset } = buildPresentationStateDataset(study, instance, { windowWidth: 256, windowCenter: 128 }, false,
      [presentationGraphicForAnnotation({ metadata: { toolName: 'Length' }, data: { handles: { points: [[10, 20, 0], [30, 40, 0]] } } }, viewport)!]);
    const parsed = parsePresentationState(await serializePresentationState(dataset).arrayBuffer());
    const restored = restorePresentationGraphic(parsed.graphics[0], viewport, instance, 'restored');
    expect(restored.metadata).toMatchObject({ toolName: 'Length', referencedImageId: 'new-session:image' });
    expect(restored.data.handles.points).toEqual([[10, 20, 0], [30, 40, 0]]);
    expect(restored.data.handles.textBox.hasMoved).toBe(false);
    expect(restored.invalidated).toBe(true);
  });

  it('restores open and closed contours and preserves every point on the next save', () => {
    const viewport = { canvasToWorld: (p: number[]) => [...p, 0], worldToCanvas: (p: number[]) => p };
    for (const points of [[1, 1, 10, 10, 20, 1], [1, 1, 10, 10, 20, 1, 1, 1]]) {
      const restored = restorePresentationGraphic({ type: 'POLYLINE', points }, viewport, instance, 'contour');
      expect(restored.data.contour.closed).toBe(points.length === 8);
      const { state } = buildPresentationStateDataset(study, instance, { windowWidth: 256, windowCenter: 128 }, false, [presentationGraphicForAnnotation(restored, viewport)!]);
      expect(state.graphics[0].points.slice(0, points.length)).toEqual(points);
    }
  });

  it('saves annotation graphics in a browser without the Node Buffer global', async () => {
    vi.stubGlobal('Buffer', undefined);
    const viewport = { getImageData: () => ({ imageData: { worldToIndex: (point: number[]) => point } }) };
    const annotation = { metadata: { toolName: 'Length' }, data: { handles: { points: [[10, 20, 0], [30, 40, 0]] } } };
    const { dataset } = buildPresentationStateDataset(study, instance,
      { windowWidth: 256, windowCenter: 128 }, false, [presentationGraphicForAnnotation(annotation, viewport)!], '1.2.3.4.6');
    const blob = serializePresentationState(dataset);
    expect(blob.type).toBe('application/dicom');
    const buffer = await blob.arrayBuffer();
    expect(String.fromCharCode(...new Uint8Array(buffer, 128, 4))).toBe('DICM');
    const parsed = parsePresentationState(buffer);
    expect(parsed.referencedSopInstanceUID).toBe(instance.sopInstanceUID);
    expect(parsed.graphics).toEqual([{ type: 'POLYLINE', points: [11, 21, 31, 41], filled: undefined }]);
  });

  it('writes a Part 10 object without pixel data and preserves the image reference', async () => {
    const { dataset, state } = buildPresentationStateDataset(study, instance,
      { windowWidth: 400, windowCenter: 40 }, false, [], '1.2.3.4.6');
    const parsed = parsePresentationState(await serializePresentationState(dataset).arrayBuffer());
    expect(parsed.sopInstanceUID).toBe(state.sopInstanceUID);
    expect(parsed.referencedSopInstanceUID).toBe(instance.sopInstanceUID);
    expect(parsed.windowWidth).toBe(400);
    expect(parsed.windowCenter).toBe(40);
  });

  it('se conserva una sola copia de la geometría tras el redondeo DICOM', async () => {
    const { dataset } = buildPresentationStateDataset(study, instance,
      { windowWidth: 256, windowCenter: 128 }, false, [
        { type: 'POLYLINE', points: [11.1761234, 21, 31, 41] },
        { type: 'POLYLINE', points: [11.176124, 21, 31, 41] },
        { type: 'POLYLINE', points: [11, 22, 31, 41] },
      ]);
    expect(parsePresentationState(await serializePresentationState(dataset).arrayBuffer()).graphics).toHaveLength(2);
  });
});
