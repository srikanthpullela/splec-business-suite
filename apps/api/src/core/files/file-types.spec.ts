import { cleanFileName, sniffAttachmentType, sniffDocumentType, sniffImageType } from './file-types';

const bytes = (...values: (number | string)[]) =>
  Uint8Array.from(values.flatMap((v) => (typeof v === 'string' ? [...v].map((c) => c.charCodeAt(0)) : [v])));

describe('file types', () => {
  it('recognises PNG, JPEG, GIF and WebP by their first bytes', () => {
    expect(sniffImageType(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a, 0))).toBe('image/png');
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(sniffImageType(bytes('GIF89a', 1, 0))).toBe('image/gif');
    expect(sniffImageType(bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 '))).toBe('image/webp');
  });

  it('rejects SVG, HTML and truncated files whatever they are called', () => {
    expect(sniffImageType(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffImageType(bytes('<html><script>alert(1)</script>'))).toBeNull();
    expect(sniffImageType(bytes('RIFF', 0, 0, 0, 0, 'WAVE'))).toBeNull();
    expect(sniffImageType(bytes(0x89, 'PNG'))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });

  it('accepts PDFs as attachments, but not as images', () => {
    expect(sniffAttachmentType(bytes('%PDF-1.7\n'))).toBe('application/pdf');
    expect(sniffImageType(bytes('%PDF-1.7\n'))).toBeNull();
    expect(sniffAttachmentType(bytes('GIF87a', 0))).toBe('image/gif');
    expect(sniffAttachmentType(bytes('PK', 3, 4))).toBeNull();
  });

  it('cleans file names and gives them the extension of their real type', () => {
    expect(cleanFileName('Screenshot 2026-12-15 at 10.42.13.png', 'image/webp')).toBe('Screenshot 2026-12-15 at 10.42.13.webp');
    expect(cleanFileName('C:\\fakepath\\receipt <1>.PDF', 'application/pdf')).toBe('receipt 1.pdf');
    expect(cleanFileName('../../etc/passwd', 'image/png')).toBe('passwd.png');
    expect(cleanFileName('', 'image/png')).toBe('image.png');
  });

  it('accepts office files, archives and plain text as documents, but never markup or programs', () => {
    const zip = bytes('PK', 3, 4, 20, 0);
    const ole = bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0);
    expect(sniffDocumentType(bytes('%PDF-1.7\n'), 'contract.txt')).toEqual({ type: 'application/pdf', ext: 'pdf' });
    expect(sniffDocumentType(zip, 'Budget 2027.XLSX')).toEqual({ type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ext: 'xlsx' });
    expect(sniffDocumentType(zip, 'installer.jar')).toEqual({ type: 'application/zip', ext: 'zip' });
    expect(sniffDocumentType(ole, 'old offer.doc')).toEqual({ type: 'application/msword', ext: 'doc' });
    expect(sniffDocumentType(ole, 'setup.msi')).toBeNull();
    expect(sniffDocumentType(bytes('name,amount\nAWS,4200\n'), 'costs.csv')).toEqual({ type: 'text/csv', ext: 'csv' });
    expect(sniffDocumentType(bytes(0xef, 0xbb, 0xbf, '  <html><script>alert(1)</script>'), 'notes.txt')).toBeNull();
    expect(sniffDocumentType(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'logo.md')).toBeNull();
    expect(sniffDocumentType(bytes('plain words'), 'run.sh')).toBeNull();
    expect(sniffDocumentType(bytes('MZ', 0x90, 0), 'tool.exe')).toBeNull();
    expect(sniffDocumentType(bytes(0xc3, 0x28), 'broken.txt')).toBeNull();
    expect(sniffDocumentType(bytes(0xef, 0xbb, 0xbf, 'Date,Total\n'), 'bank.csv')).toEqual({ type: 'text/csv', ext: 'csv' });
  });
});
