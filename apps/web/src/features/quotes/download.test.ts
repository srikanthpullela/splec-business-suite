import { describe, expect, it } from 'vitest';
import { filenameFromDisposition } from './download';

describe('filenameFromDisposition', () => {
  it('reads the quoted file name the API sends', () => {
    expect(filenameFromDisposition('attachment; filename="INV-2026-27-0001.pdf"', 'x.pdf')).toBe(
      'INV-2026-27-0001.pdf',
    );
  });

  it('prefers RFC 5987 encoded names and accepts unquoted ones', () => {
    expect(
      filenameFromDisposition('attachment; filename="a.pdf"; filename*=UTF-8\'\'QT%20Proposal.pdf', 'x.pdf'),
    ).toBe('QT Proposal.pdf');
    expect(filenameFromDisposition('inline; filename=QT-2026-27-0002-v2.pdf', 'x.pdf')).toBe(
      'QT-2026-27-0002-v2.pdf',
    );
  });

  it('falls back when the header is missing or has no file name', () => {
    expect(filenameFromDisposition(null, 'fallback.pdf')).toBe('fallback.pdf');
    expect(filenameFromDisposition('attachment', 'fallback.pdf')).toBe('fallback.pdf');
  });
});
