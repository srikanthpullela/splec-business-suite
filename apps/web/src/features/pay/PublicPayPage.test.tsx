import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PublicPayInvoiceDto, PublicPayOrderDto } from '@splec/shared';
import type { RazorpayCheckoutOptions } from './razorpay-checkout';
import PublicPayPage from './PublicPayPage';

const invoice: PublicPayInvoiceDto = {
  company: {
    name: 'Acme Digital',
    logoUrl: null,
    brandColor: '#4326c9',
    email: 'billing@acme.test',
    phone: null,
  },
  invoice: {
    number: 'INV/2026-27/0007',
    issueDate: '2026-12-01',
    dueDate: '2026-12-31',
    status: 'ISSUED',
    isOverdue: false,
    currency: 'INR',
    subtotal: '10000.00',
    taxTotal: '1800.00',
    total: '11800.00',
    amountPaid: '0.00',
    balanceDue: '11800.00',
    items: [{ description: 'Website build', quantity: '1', total: '11800.00' }],
    itemCount: 1,
  },
  client: { name: 'Blue Client' },
  payable: true,
  online: { provider: 'razorpay', keyId: 'rzp_test_Abc123', mode: 'test' },
  onlineUnavailableReason: null,
  linkExpiresAt: null,
};

const order: PublicPayOrderDto = {
  orderId: 'order_Test123456',
  keyId: 'rzp_test_Abc123',
  amount: 1180000,
  currency: 'INR',
  companyName: 'Acme Digital',
  description: 'Invoice INV/2026-27/0007',
  image: null,
  themeColor: '#4326c9',
  prefill: { name: 'Blue Client', email: 'ap@blue.test', contact: '' },
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const text = () => document.body.textContent ?? '';

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let checkout: RazorpayCheckoutOptions | null = null;

async function waitFor<T>(predicate: () => T | null | undefined | false, timeout = 3000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = predicate();
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error(`waitFor timed out:\n${text()}`);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  }
}

async function render() {
  const router = createMemoryRouter([{ path: '/pay/:token', element: <PublicPayPage /> }], {
    initialEntries: ['/pay/tok_abcdefghijklmnopqrstuvwxyz'],
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
  });
}

function payButton() {
  return [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('securely'));
}

describe('PublicPayPage', () => {
  beforeEach(() => {
    checkout = null;
    window.Razorpay = class {
      constructor(options: RazorpayCheckoutOptions) {
        checkout = options;
      }
      open() {}
      close() {}
      on() {}
    };
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    delete window.Razorpay;
    vi.unstubAllGlobals();
  });

  it('pays through Razorpay Checkout and only shows success after the server confirms it', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/order')) return json(200, order);
      if (url.endsWith('/verify')) {
        const body = JSON.parse(String(init?.body));
        return body.razorpay_signature === 'a'.repeat(64)
          ? json(200, {
              status: 'paid',
              receiptNumber: 'RCPT-00042',
              amount: '11800.00',
              currency: 'INR',
              gatewayPaymentId: body.razorpay_payment_id,
              message: 'ok',
            })
          : json(400, {
              statusCode: 400,
              message: 'Payment verification failed: the signature is invalid.',
              code: 'INVALID_SIGNATURE',
            });
      }
      return json(200, invoice);
    });
    vi.stubGlobal('fetch', fetchMock);
    await render();

    const button = await waitFor(payButton);
    expect(button.textContent).toContain('Pay ₹11,800.00 securely');
    expect(text()).toContain('Test mode');
    await act(async () => button.click());
    await waitFor(() => checkout);
    expect(checkout).toMatchObject({
      key: 'rzp_test_Abc123',
      order_id: 'order_Test123456',
      amount: 1180000,
      currency: 'INR',
      name: 'Acme Digital',
    });
    expect(
      fetchMock.mock.calls.every(([, init]) => (init as RequestInit | undefined)?.credentials === 'omit'),
    ).toBe(true);

    // A tampered callback is refused by the server — the page must not claim success.
    await act(async () =>
      checkout!.handler({
        razorpay_order_id: order.orderId,
        razorpay_payment_id: 'pay_Fake12345678',
        razorpay_signature: 'b'.repeat(64),
      }),
    );
    await waitFor(() => text().includes('signature is invalid'));
    expect(text()).not.toContain('Payment successful');

    await act(async () => payButton()!.click());
    await act(async () =>
      checkout!.handler({
        razorpay_order_id: order.orderId,
        razorpay_payment_id: 'pay_Real12345678',
        razorpay_signature: 'a'.repeat(64),
      }),
    );
    await waitFor(() => text().includes('Payment successful'));
    expect(text()).toContain('RCPT-00042');
    expect(text()).toContain('pay_Real12345678');
  });

  it('shows offline payment instructions when online payment is not enabled', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json(200, {
          ...invoice,
          online: null,
          onlineUnavailableReason: "Online payment isn't enabled for this company yet.",
        }),
      ),
    );
    await render();
    await waitFor(() => text().includes("Online payment isn't enabled"));
    expect(text()).toContain('To pay ₹11,800.00, contact Acme Digital at billing@acme.test');
    expect(payButton()).toBeUndefined();
  });

  it('explains revoked or unknown links', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json(404, {
          statusCode: 404,
          message: 'This payment link is invalid or has been revoked.',
          code: 'PAY_LINK_INVALID',
        }),
      ),
    );
    await render();
    await waitFor(() => text().includes('This payment link isn’t valid'));
    expect(payButton()).toBeUndefined();
  });
});
