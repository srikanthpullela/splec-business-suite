import { cleanFileName, sniffAttachmentType, sniffImageType } from './file-types';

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
});
