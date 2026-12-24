import { describe, expect, it } from 'vitest';
import type { DicomInstance } from '../types/dicom';
import type { DicomDataset } from '../types/dicomTags';
import { firstKeyImageIndex, parseKeyObjectSelection } from './keyImages';

const tag = (...Value: unknown[]) => ({ Value });

function selection(title: string): DicomDataset {
  return {
    '0040A043': tag({ '00080100': tag(title), '00080102': tag('DCM') }),
    '0040A375': tag({
      '0020000D': tag('1.2.3'),
      '00081115': tag({
        '0020000E': tag('1.2.3.4'), '00081199': tag({ '00081155': tag('1.2.3.4.5') }),
      }),
    }),
    '0040A730': tag({
      '0040A040': tag('IMAGE'),
      '00081199': tag({ '00081155': tag('1.2.3.4.5'), '00081160': tag(2, 4) }),
    }),
  };
}

describe('Key image navigation', () => {
  it('uses the first measured frame in series order before considering explicit markers', () => {
    const instances = [1, 2, 3].map(frameNumber => ({ sopInstanceUID: '1.2.3.4.5', frameNumber } as DicomInstance));
    const measured = [{ sopInstanceUID: '1.2.3.4.5', frameNumber: 3 }, { sopInstanceUID: '1.2.3.4.5', frameNumber: 2 }];
    const marked = [{ sopInstanceUID: '1.2.3.4.5', frameNumber: 1 }];
    expect(firstKeyImageIndex(instances, measured, marked)).toBe(1);
    expect(firstKeyImageIndex(instances, [], marked)).toBe(0);
    expect(firstKeyImageIndex(instances, [], [])).toBe(-1);
  });

  it('uses the referenced series and frames and skips rejection notes and other studies', () => {
    expect(parseKeyObjectSelection(selection('113000'), '1.2.3')).toEqual([
      { seriesInstanceUID: '1.2.3.4', sopInstanceUID: '1.2.3.4.5', frameNumber: 2 },
      { seriesInstanceUID: '1.2.3.4', sopInstanceUID: '1.2.3.4.5', frameNumber: 4 },
    ]);
    expect(parseKeyObjectSelection(selection('113001'), '1.2.3')).toEqual([]);
    expect(parseKeyObjectSelection(selection('113000'), '9.8.7')).toEqual([]);
  });
});
