import { StreamableFile } from '@nestjs/common';
import type { PdfFile } from './pdf/pdf.service';

/** PDF download response: `Content-Type: application/pdf`, `Content-Disposition: attachment; filename="INV-2026-27-0001.pdf"`. */
export function pdfResponse(file: PdfFile): StreamableFile {
  return new StreamableFile(file.buffer, {
    type: 'application/pdf',
    disposition: `attachment; filename="${file.filename}"`,
    length: file.buffer.length,
  });
}
