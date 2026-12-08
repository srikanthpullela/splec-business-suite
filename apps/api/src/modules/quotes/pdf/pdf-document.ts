import { paiseToString, toScaledInt, type PartySnapshot, type TaxMode } from '@splec/shared';
import { amountInWords } from './amount-in-words';
import {
  currencySymbol,
  formatAmount,
  formatMoney,
  formatPercent,
  formatQuantity,
  monogram,
  stateName,
} from './pdf-format';

/** One document line, amounts as 2-dp decimal strings (exactly as stored). */
export interface PdfLine {
  description: string;
  hsnSac: string | null;
  quantity: string;
  unitPrice: string;
  discountPercent: string;
  taxRate: string;
  taxableAmount: string;
  cgstAmount: string;
  sgstAmount: string;
  igstAmount: string;
  total: string;
}

export interface PdfTotals {
  subtotal: string;
  discountTotal: string;
  taxableAmount: string;
  cgstTotal: string;
  sgstTotal: string;
  igstTotal: string;
  total: string;
}

/** Everything needed to lay out an invoice or quotation — independent of where the data came from. */
export interface PdfDocumentModel {
  /** Large heading: "TAX INVOICE", "INVOICE" or "QUOTATION". */
  documentTitle: string;
  /** Shown under the heading, e.g. "INV/2026-27/0001" or "DRAFT". */
  number: string;
  /** Quotation subject line. */
  subject?: string | null;
  brand: { name: string; color?: string | null };
  /** Label/value pairs in the document details block (number, dates, place of supply…). */
  meta: { label: string; value: string }[];
  seller: PartySnapshot;
  buyer: PartySnapshot;
  sellerLabel: string;
  buyerLabel: string;
  taxMode: TaxMode;
  taxModeLabel: string;
  currency: string;
  exportNote?: string | null;
  introduction?: string | null;
  items: PdfLine[];
  totals: PdfTotals;
  /** Rows after the grand total (amount paid, balance due). */
  afterTotal?: { label: string; amount: string; negative?: boolean; strong?: boolean }[];
  /** Highlighted status line, e.g. "Accepted by Asha Rao on 7 Dec 2026". */
  statusNote?: { text: string; tone: 'success' | 'danger' | 'muted' } | null;
  /** Free-text blocks (payment terms, delivery timeline, notes, terms). Empty ones are skipped. */
  sections?: { title: string; text: string | null | undefined }[];
  watermark?: string | null;
  footerNote: string;
  info: { title: string; subject?: string };
}

type Node = Record<string, unknown>;
type TableNode = { table: { body: unknown[][]; widths?: unknown[] } };

const C = {
  text: '#111827',
  muted: '#6b7280',
  border: '#e5e7eb',
  strongBorder: '#d1d5db',
  soft: '#f5f5f7',
  success: '#047857',
  danger: '#b91c1c',
};
const DEFAULT_BRAND = '#0f3b45';
const PAGE_MARGIN_X = 36;

const label = (text: string, alignment: 'left' | 'right' = 'left'): Node => ({
  text: text.toUpperCase(),
  fontSize: 6.5,
  bold: true,
  color: C.muted,
  characterSpacing: 0.6,
  alignment,
  margin: [0, 0, 0, 3],
});

const rule = (color: string, width: number, margin: [number, number, number, number]): Node => ({
  canvas: [
    { type: 'line', x1: 0, y1: 0, x2: 595.28 - PAGE_MARGIN_X * 2, y2: 0, lineWidth: width, lineColor: color },
  ],
  margin,
});

function party(title: string, p: PartySnapshot): Node[] {
  const place = [p.city, p.state ?? stateName(p.stateCode), p.postalCode].filter(Boolean).join(', ');
  const lines = [
    p.addressLine1,
    p.addressLine2,
    place,
    p.country && p.country !== 'IN' ? p.country : null,
  ].filter((l): l is string => !!l);
  const out: Node[] = [label(title), { text: p.name, fontSize: 10, bold: true, margin: [0, 0, 0, 2] }];
  for (const l of lines) out.push({ text: l, color: C.muted });
  if (p.gstin)
    out.push({
      text: [
        { text: 'GSTIN: ', color: C.muted },
        { text: p.gstin, bold: true },
      ],
      margin: [0, 2, 0, 0],
    });
  else if (p.pan)
    out.push({ text: [{ text: 'PAN: ', color: C.muted }, { text: p.pan }], margin: [0, 2, 0, 0] });
  if (p.stateCode)
    out.push({ text: `State: ${stateName(p.stateCode)} (Code ${p.stateCode})`, color: C.muted });
  const contact = [p.email, p.phone].filter(Boolean).join(' · ');
  if (contact) out.push({ text: contact, color: C.muted });
  return out;
}

const plainLayout = {
  hLineWidth: () => 0,
  vLineWidth: () => 0,
  paddingLeft: () => 0,
  paddingRight: () => 0,
  paddingTop: () => 1,
  paddingBottom: () => 1,
};

interface Column {
  header: string;
  align: 'left' | 'right';
  width: 'auto' | '*';
  cell: (line: PdfLine, index: number) => string;
  bold?: boolean;
}

function itemsTable(m: PdfDocumentModel, intra: boolean, inter: boolean): Node {
  const sym = currencySymbol(m.currency);
  const money = (h: string) => `${h}\n(${sym})`;
  const cols: Column[] = [
    { header: '#', align: 'right', width: 'auto', cell: (_l, i) => String(i + 1) },
    { header: 'Description', align: 'left', width: '*', cell: (l) => l.description },
    { header: 'HSN/SAC', align: 'left', width: 'auto', cell: (l) => l.hsnSac || '—' },
    { header: 'Qty', align: 'right', width: 'auto', cell: (l) => formatQuantity(l.quantity) },
    { header: money('Rate'), align: 'right', width: 'auto', cell: (l) => formatAmount(l.unitPrice) },
    {
      header: 'Disc %',
      align: 'right',
      width: 'auto',
      cell: (l) => (Number(l.discountPercent) ? formatPercent(l.discountPercent) : '—'),
    },
    { header: money('Taxable'), align: 'right', width: 'auto', cell: (l) => formatAmount(l.taxableAmount) },
    {
      header: 'GST %',
      align: 'right',
      width: 'auto',
      cell: (l) => (intra || inter ? formatPercent(l.taxRate) : '—'),
    },
  ];
  if (intra) {
    cols.push({
      header: money('CGST'),
      align: 'right',
      width: 'auto',
      cell: (l) => formatAmount(l.cgstAmount),
    });
    cols.push({
      header: money('SGST'),
      align: 'right',
      width: 'auto',
      cell: (l) => formatAmount(l.sgstAmount),
    });
  }
  if (inter)
    cols.push({
      header: money('IGST'),
      align: 'right',
      width: 'auto',
      cell: (l) => formatAmount(l.igstAmount),
    });
  cols.push({
    header: money('Amount'),
    align: 'right',
    width: 'auto',
    cell: (l) => formatAmount(l.total),
    bold: true,
  });

  const header = cols.map((c) => ({
    text: c.header,
    bold: true,
    fontSize: 6.5,
    color: C.muted,
    alignment: c.align,
  }));
  const body: unknown[][] = [header];
  m.items.forEach((line, i) =>
    body.push(
      cols.map((c) => ({
        text: c.cell(line, i),
        alignment: c.align,
        bold: !!c.bold,
        noWrap: c.width !== '*' && c.header !== 'HSN/SAC',
      })),
    ),
  );
  if (!m.items.length)
    body.push([
      {
        text: 'No line items.',
        colSpan: cols.length,
        alignment: 'center',
        color: C.muted,
        margin: [0, 6, 0, 6],
      },
      ...cols.slice(1).map(() => ({})),
    ]);

  return {
    table: { headerRows: 1, dontBreakRows: true, widths: cols.map((c) => c.width), body },
    fontSize: 7.5,
    layout: {
      hLineWidth: (i: number, node: TableNode) =>
        i === 0 || i === node.table.body.length ? 0 : i === 1 ? 0.8 : 0.5,
      vLineWidth: () => 0,
      hLineColor: (i: number) => (i === 1 ? C.strongBorder : C.border),
      paddingLeft: (i: number) => (i === 0 ? 4 : 3),
      paddingRight: (i: number, node: TableNode) => (i === (node.table.widths?.length ?? 0) - 1 ? 4 : 3),
      paddingTop: () => 4,
      paddingBottom: () => 4,
      fillColor: (row: number) => (row === 0 ? C.soft : null),
    },
    margin: [0, 4, 0, 0],
  };
}

/** Taxable value and tax per GST rate, summed exactly in paise. */
export function taxSummaryByRate(items: PdfLine[]) {
  const byRate = new Map<string, { taxable: bigint; cgst: bigint; sgst: bigint; igst: bigint }>();
  for (const it of items) {
    const key = String(Number(it.taxRate));
    const r = byRate.get(key) ?? { taxable: 0n, cgst: 0n, sgst: 0n, igst: 0n };
    r.taxable += toScaledInt(it.taxableAmount, 2);
    r.cgst += toScaledInt(it.cgstAmount, 2);
    r.sgst += toScaledInt(it.sgstAmount, 2);
    r.igst += toScaledInt(it.igstAmount, 2);
    byRate.set(key, r);
  }
  return [...byRate.entries()]
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([rate, v]) => ({
      rate,
      taxable: paiseToString(v.taxable),
      cgst: paiseToString(v.cgst),
      sgst: paiseToString(v.sgst),
      igst: paiseToString(v.igst),
      tax: paiseToString(v.cgst + v.sgst + v.igst),
    }));
}

function taxSummaryTable(m: PdfDocumentModel, intra: boolean, inter: boolean): Node[] {
  if (!(intra || inter) || !m.items.length) return [];
  const sym = currencySymbol(m.currency);
  const head = [
    'Rate',
    `Taxable (${sym})`,
    ...(intra ? [`CGST (${sym})`, `SGST (${sym})`] : [`IGST (${sym})`]),
    `Total tax (${sym})`,
  ];
  const rows = taxSummaryByRate(m.items).map((r) => [
    formatPercent(r.rate),
    formatAmount(r.taxable),
    ...(intra ? [formatAmount(r.cgst), formatAmount(r.sgst)] : [formatAmount(r.igst)]),
    formatAmount(r.tax),
  ]);
  return [
    label('Tax summary'),
    {
      table: {
        widths: head.map((_h, i) => (i === 0 ? 'auto' : '*')),
        body: [
          head.map((h, i) => ({
            text: h,
            bold: true,
            color: C.muted,
            alignment: i === 0 ? 'left' : 'right',
          })),
          ...rows.map((r) =>
            r.map((v, i) => ({ text: v, alignment: i === 0 ? 'left' : 'right', noWrap: true })),
          ),
        ],
      },
      fontSize: 7,
      layout: {
        hLineWidth: (i: number, node: TableNode) => (i === 0 ? 0 : i === node.table.body.length ? 0.5 : 0.5),
        vLineWidth: () => 0,
        hLineColor: () => C.border,
        paddingLeft: (i: number) => (i === 0 ? 0 : 4),
        paddingRight: (i: number, node: TableNode) => (i === (node.table.widths?.length ?? 0) - 1 ? 0 : 4),
        paddingTop: () => 2.5,
        paddingBottom: () => 2.5,
      },
      margin: [0, 0, 0, 10],
    },
  ];
}

function totalsTable(m: PdfDocumentModel, intra: boolean, inter: boolean): Node {
  const money = (v: string) => formatMoney(v, m.currency);
  type Row = { label: string; value: string; strong?: boolean; topRule?: boolean };
  const rows: Row[] = [{ label: 'Subtotal', value: money(m.totals.subtotal) }];
  if (Number(m.totals.discountTotal) > 0)
    rows.push({ label: 'Discount', value: `− ${money(m.totals.discountTotal)}` });
  rows.push({ label: 'Taxable value', value: money(m.totals.taxableAmount) });
  if (intra) {
    rows.push({ label: 'CGST', value: money(m.totals.cgstTotal) });
    rows.push({ label: 'SGST', value: money(m.totals.sgstTotal) });
  }
  if (inter) rows.push({ label: 'IGST', value: money(m.totals.igstTotal) });
  rows.push({ label: 'Total', value: money(m.totals.total), strong: true, topRule: true });
  for (const r of m.afterTotal ?? [])
    rows.push({ label: r.label, value: `${r.negative ? '− ' : ''}${money(r.amount)}`, strong: r.strong });

  const ruleRows = new Set(rows.map((r, i) => (r.topRule ? i : -1)).filter((i) => i >= 0));
  return {
    table: {
      widths: ['*', 'auto'],
      body: rows.map((r) => [
        {
          text: r.label,
          color: r.strong ? C.text : C.muted,
          bold: !!r.strong,
          fontSize: r.strong ? 10.5 : 8.5,
        },
        {
          text: r.value,
          alignment: 'right',
          bold: !!r.strong,
          fontSize: r.strong ? 10.5 : 8.5,
          noWrap: true,
        },
      ]),
    },
    layout: {
      hLineWidth: (i: number) => (ruleRows.has(i) ? 0.8 : 0),
      vLineWidth: () => 0,
      hLineColor: () => C.strongBorder,
      paddingLeft: () => 0,
      paddingRight: () => 0,
      paddingTop: (i: number) => (ruleRows.has(i) ? 5 : 1.5),
      paddingBottom: () => 1.5,
    },
  };
}

function sectionsGrid(sections: { title: string; text: string }[]): Node[] {
  const out: Node[] = [];
  for (let i = 0; i < sections.length; i += 2) {
    const pair = sections.slice(i, i + 2);
    out.push({
      columns: pair.map((s) => ({ width: '*', stack: [label(s.title), { text: s.text, lineHeight: 1.25 }] })),
      columnGap: 24,
      margin: [0, 0, 0, 10],
    });
  }
  return out;
}

/** Builds the pdfmake document definition (A4) for an invoice or quotation. Pure — no I/O. */
export function buildPdfDefinition(m: PdfDocumentModel): Node {
  const brand = /^#[0-9a-fA-F]{6}$/.test(m.brand.color ?? '') ? m.brand.color! : DEFAULT_BRAND;
  const intra = m.taxMode === 'INTRA_STATE';
  const inter = m.taxMode === 'INTER_STATE';
  const tagline = [
    m.seller.legalName && m.seller.legalName !== m.brand.name ? m.seller.legalName : null,
    m.seller.gstin ? `GSTIN ${m.seller.gstin}` : null,
  ]
    .filter(Boolean)
    .join('  ·  ');

  const content: Node[] = [
    {
      columns: [
        {
          width: 34,
          stack: [
            { canvas: [{ type: 'rect', x: 0, y: 0, w: 34, h: 34, r: 7, color: brand }] },
            {
              text: monogram(m.brand.name),
              color: '#ffffff',
              bold: true,
              fontSize: 12.5,
              alignment: 'center',
              margin: [0, -25, 0, 0],
            },
          ],
        },
        {
          width: '*',
          margin: [10, 2, 8, 0],
          stack: [
            { text: m.brand.name, fontSize: 14, bold: true },
            ...(tagline ? [{ text: tagline, color: C.muted, fontSize: 7.5, margin: [0, 2, 0, 0] }] : []),
          ],
        },
        {
          width: 'auto',
          stack: [
            {
              text: m.documentTitle,
              fontSize: 16,
              bold: true,
              color: brand,
              alignment: 'right',
              characterSpacing: 0.6,
            },
            { text: m.number, fontSize: 9.5, bold: true, alignment: 'right', margin: [0, 2, 0, 0] },
          ],
        },
      ],
    },
    rule(brand, 1.5, [0, 12, 0, 12]),
    {
      columns: [
        { width: '*', stack: party(m.sellerLabel, m.seller) },
        {
          width: 'auto',
          table: {
            body: m.meta.map((r) => [
              { text: r.label, color: C.muted, margin: [0, 0, 12, 0] },
              { text: r.value, alignment: 'right', bold: true },
            ]),
          },
          layout: plainLayout,
        },
      ],
      columnGap: 16,
    },
    rule(C.border, 0.75, [0, 10, 0, 10]),
    {
      columns: [
        { width: '*', stack: party(m.buyerLabel, m.buyer) },
        {
          width: 'auto',
          stack: [
            label('Tax treatment', 'right'),
            { text: m.taxModeLabel, alignment: 'right' },
            ...(m.exportNote
              ? [{ text: m.exportNote, bold: true, alignment: 'right', margin: [0, 2, 0, 0] }]
              : []),
          ],
        },
      ],
      columnGap: 16,
    },
    rule(C.border, 0.75, [0, 10, 0, 8]),
  ];

  if (m.subject) content.push({ text: m.subject, fontSize: 11.5, bold: true, margin: [0, 0, 0, 4] });
  if (m.introduction) content.push({ text: m.introduction, lineHeight: 1.25, margin: [0, 0, 0, 8] });
  content.push(itemsTable(m, intra, inter));
  content.push({
    columns: [
      {
        width: '*',
        stack: [
          ...taxSummaryTable(m, intra, inter),
          label('Amount in words'),
          { text: amountInWords(m.totals.total, m.currency), bold: true, lineHeight: 1.2 },
        ],
      },
      { width: 200, stack: [totalsTable(m, intra, inter)] },
    ],
    columnGap: 28,
    margin: [0, 12, 0, 12],
  });

  if (m.statusNote) {
    const color =
      m.statusNote.tone === 'success' ? C.success : m.statusNote.tone === 'danger' ? C.danger : C.muted;
    content.push({ text: m.statusNote.text, bold: true, color, margin: [0, 0, 0, 10] });
  }

  const sections = (m.sections ?? []).filter(
    (s): s is { title: string; text: string } => !!s.text && !!s.text.trim(),
  );
  if (sections.length) {
    content.push(rule(C.border, 0.75, [0, 0, 0, 10]));
    content.push(...sectionsGrid(sections));
  }
  content.push({ text: `For ${m.seller.name}`, alignment: 'right', bold: true, margin: [0, 16, 0, 0] });

  return {
    pageSize: 'A4',
    pageMargins: [PAGE_MARGIN_X, 36, PAGE_MARGIN_X, 48],
    info: {
      title: m.info.title,
      subject: m.info.subject ?? m.info.title,
      author: m.seller.name,
      creator: 'Elqyra Business Suite',
      producer: 'Elqyra Business Suite',
    },
    defaultStyle: { font: 'Roboto', fontSize: 8.5, color: C.text, lineHeight: 1.15 },
    ...(m.watermark ? { watermark: { text: m.watermark, color: '#9ca3af', opacity: 0.12, bold: true } } : {}),
    content,
    footer: (currentPage: number, pageCount: number) => ({
      margin: [PAGE_MARGIN_X, 14, PAGE_MARGIN_X, 0],
      columns: [
        { text: m.footerNote, fontSize: 7, color: C.muted },
        {
          text: `Page ${currentPage} of ${pageCount}`,
          width: 'auto',
          fontSize: 7,
          color: C.muted,
          alignment: 'right',
        },
      ],
    }),
  };
}

// ───────────────────────────── Rendering ─────────────────────────────

interface PdfKitDocument {
  on(event: 'data', cb: (chunk: Buffer) => void): void;
  on(event: 'end', cb: () => void): void;
  on(event: 'error', cb: (err: Error) => void): void;
  end(): void;
}
interface PdfPrinter {
  createPdfKitDocument(definition: object): PdfKitDocument;
}

let printer: PdfPrinter | null = null;

/** pdfmake 0.2's Node entry is the PdfPrinter class; Roboto (incl. the ₹ glyph) comes from its bundled VFS. */
function getPrinter(): PdfPrinter {
  if (!printer) {
    const Printer = require('pdfmake') as new (fonts: Record<string, Record<string, Buffer>>) => PdfPrinter;
    const vfs = require('pdfmake/build/vfs_fonts') as Record<string, string>;
    const font = (file: string) => {
      const data = vfs[file];
      if (!data) throw new Error(`pdfmake font ${file} is missing`);
      return Buffer.from(data, 'base64');
    };
    printer = new Printer({
      Roboto: {
        normal: font('Roboto-Regular.ttf'),
        bold: font('Roboto-Medium.ttf'),
        italics: font('Roboto-Italic.ttf'),
        bolditalics: font('Roboto-MediumItalic.ttf'),
      },
    });
  }
  return printer;
}

/** Renders a document definition to a PDF in memory. */
export function renderPdf(definition: object): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    try {
      const doc = getPrinter().createPdfKitDocument(definition);
      const chunks: Buffer[] = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      doc.end();
    } catch (err) {
      reject(err as Error);
    }
  });
}

export function renderDocument(model: PdfDocumentModel): Promise<Buffer> {
  return renderPdf(buildPdfDefinition(model));
}
