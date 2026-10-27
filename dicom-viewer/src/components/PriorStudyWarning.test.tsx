import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import PriorStudyWarning from './PriorStudyWarning';

describe('prior study identification', () => {
  it('does not label another series from the current study as a prior', () => {
    expect(renderToStaticMarkup(<PriorStudyWarning currentStudyInstanceUID="1.2.3"
      displayedStudyInstanceUID="1.2.3" studyDate="20261021" />)).toBe('');
    expect(renderToStaticMarkup(<PriorStudyWarning currentStudyInstanceUID="1.2.3" />)).toBe('');
  });

  it('warns for a different study UID, even on the same date', () => {
    const html = renderToStaticMarkup(<PriorStudyWarning currentStudyInstanceUID="1.2.3"
      displayedStudyInstanceUID="1.2.4" studyDate="20261021" studyDescription="CT de control" />);
    expect(html).toContain('ESTUDIO PREVIO');
    expect(html).toContain('NO ES EL ESTUDIO ACTUAL');
    expect(html).toContain('21/10/2026');
    expect(html).toContain('CT de control');
  });

  it('still warns without study metadata and escapes descriptions', () => {
    const html = renderToStaticMarkup(<PriorStudyWarning currentStudyInstanceUID="1.2.3"
      displayedStudyInstanceUID="1.2.4" studyDescription="<script>test</script>" />);
    expect(html).toContain('ESTUDIO PREVIO');
    expect(html).toContain('Fecha no disponible');
    expect(html).not.toContain('<script>');
  });
});
