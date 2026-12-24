import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import SameDayImagesWarning from './SameDayImagesWarning';

describe('same-day image warning', () => {
  it('identifies both examinations and the acquisition date', () => {
    const html = renderToStaticMarkup(<SameDayImagesWarning context={{
      requested_accession: 'ACC-2',
      source_accession: 'ACC-1',
      study_date: '20261222',
      study_description: 'Barrido',
    }} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('Imágenes coincidentes');
    expect(html).toContain('ACC-2');
    expect(html).toContain('ACC-1');
    expect(html).toContain('22/12/2026');
  });
});
