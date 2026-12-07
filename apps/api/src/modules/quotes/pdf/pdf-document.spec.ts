import { calculateInvoice, type PartySnapshot } from '@splec/shared';
import {
  buildPdfDefinition,
  renderDocument,
  taxSummaryByRate,
  type PdfDocumentModel,
  type PdfLine,
} from './pdf-document';
import { quotationPdfModel } from './pdf.service';
import { currencySymbol, formatDocDate, formatMoney, formatQuantity, monogram } from './pdf-format';

const party = (name: string, stateCode: string): PartySnapshot => ({
  name,
  legalName: null,
  gstin: null,
  pan: null,
  addressLine1: '1 MG Road',
  addressLine2: null,
  city: 'Hyderabad',
  state: null,
  stateCode,
  postalCode: '500001',
  country: 'IN',
  email: 'a@b.in',
  phone: null,
});

function model(
  taxMode: PdfDocumentModel['taxMode'],
  extra: Partial<PdfDocumentModel> = {},
): PdfDocumentModel {
  const raw = [
    {
      description: 'Development',
      hsnSac: '998314',
      quantity: '10',
      unitPrice: '2500',
      discountPercent: '10',
      taxRate: '18',
    },
    {
      description: 'Hosting',
      hsnSac: null,
      quantity: '1',
      unitPrice: '12000',
      discountPercent: '0',
      taxRate: '12',
    },
  ];
  const calc = calculateInvoice(raw, taxMode);
  const items: PdfLine[] = raw.map((r, i) => ({ ...r, ...calc.lines[i]! }));
  return {
    documentTitle: 'TAX INVOICE',
    number: 'INV/2026-27/0001',
    brand: { name: 'Splec Developers', color: '#0f766e' },
    meta: [{ label: 'Invoice no.', value: 'INV/2026-27/0001' }],
    seller: party('Splec Developers Pvt Ltd', '36'),
    buyer: party('Acme Retail', '29'),
    sellerLabel: 'From',
    buyerLabel: 'Bill to',
    taxMode,
    taxModeLabel: taxMode,
    currency: 'INR',
    items,
    totals: calc,
    sections: [
      { title: 'Notes', text: 'Thank you' },
      { title: 'Terms', text: '' },
    ],
    footerNote: 'This is a computer-generated document.',
    info: { title: 'Invoice INV/2026-27/0001' },
    ...extra,
  };
}

const json = (v: unknown) => JSON.stringify(v);

describe('PDF builder', () => {
  it('renders an A4 PDF buffer in memory', async () => {
    const buf = await renderDocument(
      model('INTRA_STATE', { watermark: 'DRAFT', statusNote: { text: 'Paid in full', tone: 'success' } }),
    );
    expect(Buffer.isBuffer(buf)).toBe(true);
    expect(buf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(5_000);
  });

  it('renders an empty, export quotation too', async () => {
    const buf = await renderDocument(
      model('EXPORT', { documentTitle: 'QUOTATION', items: [], exportNote: 'Supply meant for export' }),
    );
    expect(buf.subarray(0, 4).toString('latin1')).toBe('%PDF');
  });

  it('shows CGST + SGST columns for intra-state and IGST for inter-state supplies', () => {
    const intra = json(buildPdfDefinition(model('INTRA_STATE')));
    expect(intra).toContain('CGST\\n(₹)');
    expect(intra).toContain('SGST\\n(₹)');
    expect(intra).not.toContain('IGST');
    const inter = json(buildPdfDefinition(model('INTER_STATE')));
    expect(inter).toContain('IGST\\n(₹)');
    expect(inter).not.toContain('CGST');
    const exp = json(buildPdfDefinition(model('EXPORT')));
    expect(exp).not.toContain('GST\\n(₹)');
  });

  it('includes totals with ₹, amount in words and skips empty sections', () => {
    const m = model('INTRA_STATE');
    const def = json(buildPdfDefinition(m));
    expect(def).toContain(formatMoney(m.totals.total));
    expect(def).toContain('Indian Rupees');
    expect(def).toContain('Thank you');
    expect(def).not.toContain('"TERMS"');
  });

  it('summarises tax by rate exactly', () => {
    const summary = taxSummaryByRate(model('INTRA_STATE').items);
    expect(summary.map((s) => s.rate)).toEqual(['12', '18']);
    expect(summary[1]).toMatchObject({
      taxable: '22500.00',
      cgst: '2025.00',
      sgst: '2025.00',
      tax: '4050.00',
    });
  });

  it('maps a quotation document (status note, version, payment terms)', () => {
    const base = model('INTER_STATE');
    const m = quotationPdfModel(
      {
        number: 'QT/2026-27/0001-v2',
        title: 'Website revamp',
        status: 'ACCEPTED',
        version: 2,
        issueDate: '2026-12-07',
        validUntil: '2027-01-06',
        currency: 'INR',
        taxMode: 'INTER_STATE',
        placeOfSupplyStateCode: '29',
        ...base.totals,
        taxTotal: '0.00',
        introduction: 'Hello',
        paymentTerms: '50% advance',
        deliveryTimeline: '6 weeks',
        notes: null,
        terms: null,
        exportNote: null,
        seller: base.seller,
        buyer: base.buyer,
        items: base.items.map((l, position) => ({ ...l, position })),
        sentAt: '2026-12-07T10:00:00.000Z',
        respondedAt: '2026-12-08T10:00:00.000Z',
        respondedByName: 'Asha Rao',
        rejectionReason: null,
      },
      { displayName: 'Splec', brandColor: null },
    );
    expect(m.documentTitle).toBe('QUOTATION');
    expect(m.meta).toContainEqual({ label: 'Version', value: 'v2' });
    expect(m.meta).toContainEqual({ label: 'Place of supply', value: 'Karnataka (29)' });
    expect(m.statusNote).toEqual({ text: 'Accepted by Asha Rao on 8 Dec 2026.', tone: 'success' });
    expect(m.sections?.map((s) => s.title)).toEqual([
      'Payment terms',
      'Delivery timeline',
      'Notes',
      'Terms & conditions',
    ]);
    expect(m.watermark).toBeNull();
  });
});

describe('PDF formatting', () => {
  it('formats money en-IN with the currency symbol', () => {
    expect(formatMoney('11800000.5')).toBe('₹1,18,00,000.50');
    expect(formatMoney('0')).toBe('₹0.00');
    expect(formatMoney('1234.5', 'USD')).toBe('$1,234.50');
    expect(currencySymbol('INR')).toBe('₹');
  });

  it('formats quantities, dates and monograms', () => {
    expect(formatQuantity('2.500')).toBe('2.5');
    expect(formatQuantity('1000000')).toBe('10,00,000');
    expect(formatDocDate('2026-03-04')).toBe('4 Mar 2026');
    expect(formatDocDate(new Date('2026-12-31T00:00:00Z'))).toBe('31 Dec 2026');
    expect(monogram('Splec Developers Pvt Ltd')).toBe('SL');
    expect(monogram('acme')).toBe('A');
  });
});
