import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { calculateInvoice, type PartySnapshot, type PublicQuotationDto } from '@splec/shared';
import { TooltipProvider } from '@/components/ui/tooltip';
import PublicQuotePage from './PublicQuotePage';

const party = (name: string, stateCode: string): PartySnapshot => ({
  name,
  legalName: null,
  gstin: null,
  pan: null,
  addressLine1: null,
  addressLine2: null,
  city: 'Hyderabad',
  state: null,
  stateCode,
  postalCode: null,
  country: 'IN',
  email: null,
  phone: null,
});

const line = {
  description: 'Website redesign',
  hsnSac: '998314',
  quantity: '1',
  unitPrice: '100000.00',
  discountPercent: '0',
  taxRate: '18',
};
const calc = calculateInvoice([line], 'INTRA_STATE');

function quote(
  overrides: Partial<PublicQuotationDto['quotation']> = {},
  canRespond = true,
): PublicQuotationDto {
  return {
    company: {
      displayName: 'Splec Developers',
      legalName: null,
      logoUrl: null,
      brandColor: '#0f766e',
      email: 'sales@splec.test',
      phone: null,
      website: null,
    },
    canRespond,
    superseded: false,
    quotation: {
      number: 'QT/2026-27/0001',
      title: 'Website revamp',
      status: 'SENT',
      version: 1,
      issueDate: '2026-12-07',
      validUntil: '2027-01-06',
      currency: 'INR',
      taxMode: 'INTRA_STATE',
      placeOfSupplyStateCode: '36',
      subtotal: calc.subtotal,
      discountTotal: calc.discountTotal,
      taxableAmount: calc.taxableAmount,
      cgstTotal: calc.cgstTotal,
      sgstTotal: calc.sgstTotal,
      igstTotal: calc.igstTotal,
      taxTotal: calc.taxTotal,
      total: calc.total,
      introduction: null,
      paymentTerms: '50% advance',
      deliveryTimeline: null,
      notes: null,
      terms: null,
      exportNote: null,
      seller: party('Splec Developers Pvt Ltd', '36'),
      buyer: party('Acme Retail', '36'),
      items: [{ ...line, ...calc.lines[0]!, position: 0 }],
      sentAt: '2026-12-07T10:00:00.000Z',
      respondedAt: null,
      respondedByName: null,
      rejectionReason: null,
      ...overrides,
    },
  };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let root: Root | null = null;
let container: HTMLDivElement | null = null;

async function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter([{ path: '/q/:token', element: <PublicQuotePage /> }], {
    initialEntries: [path],
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <QueryClientProvider client={qc}>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </QueryClientProvider>,
    );
  });
}

function unmount() {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
}

async function waitFor<T>(predicate: () => T | null | undefined | false, timeout = 3000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = predicate();
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error('waitFor timed out:\n' + document.body.textContent);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }
}

const text = () => document.body.textContent ?? '';
const buttons = (scope: ParentNode, label: string) =>
  Array.from(scope.querySelectorAll('button')).filter((b) => b.textContent?.trim() === label);

async function click(el: Element) {
  await act(async () => {
    (el as HTMLElement).click();
  });
}

async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('PublicQuotePage', () => {
  afterEach(() => {
    unmount();
    vi.unstubAllGlobals();
  });

  it('shows the branded quotation and records an acceptance with the typed name', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/v1/public/quotes/tok123' && !init?.body) return json(200, quote());
      if (url === '/api/v1/public/quotes/tok123/respond') {
        const body = JSON.parse(String(init?.body)) as { name: string };
        return json(
          200,
          quote(
            { status: 'ACCEPTED', respondedByName: body.name, respondedAt: '2026-12-08T09:00:00.000Z' },
            false,
          ),
        );
      }
      return json(404, { message: 'Not found' });
    });
    vi.stubGlobal('fetch', fetchMock);
    await renderAt('/q/tok123');

    await waitFor(() => text().includes('Splec Developers'));
    expect(text()).toContain('QT/2026-27/0001');
    expect(text()).toContain('Website revamp');
    expect(document.querySelector('a[download]')).toHaveAttribute('href', '/api/v1/public/quotes/tok123/pdf');

    await click(buttons(document, 'Accept quotation')[0]!);
    const dialog = await waitFor(() => document.querySelector('[role="dialog"]'));
    const confirm = buttons(dialog, 'Accept quotation')[0]!;
    expect(confirm).toBeDisabled();
    await typeInto(dialog.querySelector('input')!, 'Asha Rao');
    await click(dialog.querySelector('[role="checkbox"]')!);
    expect(confirm).not.toBeDisabled();
    await click(confirm);

    await waitFor(() => text().includes('Accepted — thank you!'));
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/respond'))!;
    expect(JSON.parse(String(call[1]?.body))).toEqual({ decision: 'ACCEPT', name: 'Asha Rao' });
    expect(call[1]?.credentials).toBe('omit');
    expect(buttons(document, 'Accept quotation')).toHaveLength(0);
  });

  it('explains expired and invalid links', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes('expired-token')
          ? json(404, { statusCode: 404, message: 'This quotation link has expired.', code: 'LINK_EXPIRED' })
          : json(404, { statusCode: 404, message: 'Not found', code: 'NOT_FOUND' }),
      ),
    );
    await renderAt('/q/expired-token');
    await waitFor(() => text().includes('This quotation link has expired'));
    unmount();
    await renderAt('/q/unknown-token');
    await waitFor(() => text().includes("This link isn't valid"));
  });
});
