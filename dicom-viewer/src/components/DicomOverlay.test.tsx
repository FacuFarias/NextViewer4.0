import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DicomStudy } from '../types/dicom';
import DicomOverlay from './DicomOverlay';

const study: DicomStudy = {
  studyInstanceUID: '1.2.3', patientName: 'Synthetic', patientID: 'TEST',
  studyDate: '20261020', studyDescription: 'Synthetic study', modality: 'CT', series: [],
};

describe('study notes overlay', () => {
  function render(studyNotes?: string) {
    return renderToStaticMarkup(<DicomOverlay study={study} instance={null} imageIndex={0}
      totalImages={1} windowLevel={{ windowWidth: 400, windowCenter: 40 }} studyNotes={studyNotes} />);
  }

  it('omits the notes block without authorized nonempty text', () => {
    expect(render()).not.toContain('Notas:');
    expect(render('')).not.toContain('<details');
  });

  it('renders notes as a left overlay tag and escapes literal markup', () => {
    const html = render('Técnico: dolor\n<script>alert(1)</script>');
    expect(html).toContain('overlay-top-left has-study-notes');
    expect(html.indexOf('Notas:')).toBeGreaterThan(html.indexOf('ID:'));
    expect(html.indexOf('Notas:')).toBeLessThan(html.indexOf('overlay-top-right'));
    expect(html).not.toContain('Ver más');
    expect(html).not.toContain('<details');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});

it('places examination age above left and series identity below right', () => {
  const html = renderToStaticMarkup(<DicomOverlay study={{ ...study, patientBirthDate: '19801022' }}
    instance={null} imageIndex={0} totalImages={1} windowLevel={{ windowWidth: 400, windowCenter: 40 }}
    series={{ seriesInstanceUID: '1.2.3.4', seriesNumber: 7, seriesDescription: 'T2 AXIAL', modality: 'MR', instances: [] }} />);
  const topRight = html.slice(html.indexOf('overlay-top-right'), html.indexOf('overlay-bottom-left'));
  const bottomRight = html.slice(html.indexOf('overlay-bottom-right'));
  const topLeft = html.slice(html.indexOf('overlay-top-left'), html.indexOf('overlay-top-right'));
  expect(topLeft).toContain('Edad:');
  expect(topLeft).toContain('45 años');
  expect(html).not.toContain('Nacimiento:');
  expect(topRight).not.toContain('Edad:');
  expect(bottomRight).toContain('Serie:');
  expect(bottomRight).toContain('>7<');
  expect(bottomRight).toContain('T2 AXIAL');
  expect(topRight).not.toContain('T2 AXIAL');
});
