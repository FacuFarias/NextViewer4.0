import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DicomSeries } from '../types/dicom';
import { InstanceMarkers } from './InstanceMarkers';
import { instanceProgressKey } from '../services/instanceProgress';

const series: DicomSeries = {
  seriesInstanceUID: '1.2', seriesNumber: 1, seriesDescription: '', modality: 'MR',
  numberOfInstances: 32, instances: [],
};

describe('instance markers', () => {
  it('shows all 32 gray segments before instance metadata or pixels load', () => {
    const html = renderToStaticMarkup(<InstanceMarkers studyUID="study" series={series} progress={{}} />);
    expect(html.match(/class="instance-marker pending"/g)).toHaveLength(32);
    expect(html).toContain('32 instancias: 32 no descargadas');
  });

  it('renders individual states and identifies the instance in its tooltip', () => {
    const html = renderToStaticMarkup(<InstanceMarkers studyUID="study" series={series} progress={{
      [instanceProgressKey('study', '1.2')]: [
        { sopInstanceUID: 'a', instanceNumber: 1, status: 'pending' },
        { sopInstanceUID: 'b', instanceNumber: 2, status: 'downloaded' },
        { sopInstanceUID: 'c', instanceNumber: 3, status: 'viewed' },
      ],
    }} />);
    expect(html.match(/class="instance-marker /g)).toHaveLength(3);
    expect(html).toContain('instance-marker downloaded');
    expect(html).toContain('Instancia 3: Vista');
    expect(html).toContain('3 instancias: 1 no descargadas, 1 descargadas, 1 vistas');
  });
});
