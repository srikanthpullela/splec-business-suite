import { z } from 'zod';
import type {
  IntegrationStatus,
  InvoiceStatus,
  PaymentGateway,
  PaymentMethod,
  PaymentStatus,
} from '../enums';
import { listQuerySchema, uuidSchema } from './common';
import type { ConnectIntegrationResultDto, IntegrationConnectionDto } from './platform';

// Zod schemas & DTOs for online invoice payments (payment gateways — Razorpay first) and public pay links.
// Shared by API validation and web forms. Card / UPI details never reach Elqyra: checkout is hosted by the gateway.

// ───────────────────────────── Constants ─────────────────────────────

export const RAZORPAY_PROVIDER_KEY = 'razorpay';
/** Hosted Razorpay Checkout script (allowed by the app's CSP). */
export const RAZORPAY_CHECKOUT_SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';
/** Webhook events the company must enable in Razorpay → Settings → Webhooks. */
export const RAZORPAY_WEBHOOK_EVENTS = ['payment.captured', 'order.paid', 'payment.failed'] as const;
export const RAZORPAY_DOCS = {
  apiKeys: 'https://razorpay.com/docs/payments/dashboard/account-settings/api-keys/',
  webhooks: 'https://razorpay.com/docs/webhooks/setup-edit-payments/',
  dashboard: 'https://dashboard.razorpay.com/',
} as const;

export type RazorpayMode = 'test' | 'live';

/** Public invoice pay links stay valid for this many days (revocable at any time). */
export const PAY_LINK_TTL_DAYS = 90;
/** At most this many active pay links are kept per invoice — older ones are revoked automatically. */
export const PAY_LINK_MAX_ACTIVE = 5;

export const PAYMENT_ORDER_STATUSES = ['CREATED', 'PAID', 'FAILED', 'EXPIRED'] as const;
export type PaymentOrderStatus = (typeof PAYMENT_ORDER_STATUSES)[number];

export type GatewayWebhookStatus = 'RECEIVED' | 'PROCESSED' | 'IGNORED' | 'FAILED';

/** `rzp_test_…` → test, `rzp_live_…` → live, anything else → null. */
export function razorpayModeFromKeyId(keyId: string | null | undefined): RazorpayMode | null {
  const m = /^rzp_(test|live)_/.exec((keyId ?? '').trim());
  return m ? (m[1] as RazorpayMode) : null;
}

// ───────────────────────────── Razorpay connection ─────────────────────────────

/** Body of `POST /integrations/razorpay/connect` (the generic connect endpoint). */
export const razorpayConnectSchema = z.object({
  keyId: z
    .string()
    .trim()
    .min(1, 'Key ID is required')
    .max(64, 'Key ID is too long')
    .regex(/^rzp_(test|live)_[A-Za-z0-9]+$/, 'Key ID starts with rzp_test_ or rzp_live_'),
  keySecret: z.string().trim().min(8, 'Key secret looks too short').max(256, 'Key secret is too long'),
  webhookSecret: z
    .string()
    .trim()
    .min(8, 'Use at least 8 characters — a long random string is best')
    .max(256, 'Webhook secret is too long'),
});
export type RazorpayConnectInput = z.input<typeof razorpayConnectSchema>;
export type RazorpayConnectData = z.output<typeof razorpayConnectSchema>;

/** Result of connecting Razorpay: the generic connect result plus the webhook to configure in Razorpay. */
export interface RazorpayConnectResultDto extends ConnectIntegrationResultDto {
  connection: IntegrationConnectionDto;
  mode: RazorpayMode;
  webhookUrl: string;
  webhookEvents: string[];
}

export interface RazorpayConnectionDto {
  id: string;
  status: IntegrationStatus;
  mode: RazorpayMode;
  /** e.g. `rzp_test_••••AbCd` — the full key id is only exposed to payers' checkout. */
  keyIdMasked: string;
  /** Paste into Razorpay → Settings → Webhooks. */
  webhookUrl: string;
  connectedAt: string;
  updatedAt: string;
  connectedBy: { name: string; email: string } | null;
  lastError: string | null;
}

export interface RazorpayWebhookSummary {
  receivedAt: string;
  eventType: string | null;
  status: GatewayWebhookStatus;
  signatureValid: boolean;
  error: string | null;
}

/** `GET /gateways/razorpay` — never contains secrets. */
export interface RazorpayStatusDto {
  connected: boolean;
  connection: RazorpayConnectionDto | null;
  webhookEvents: string[];
  /** Most recent webhook delivery of any kind (including rejected signatures). */
  lastWebhook: RazorpayWebhookSummary | null;
  /** Most recent webhook whose signature verified. */
  lastValidWebhookAt: string | null;
  currency: string;
  stats: {
    ordersAwaitingPayment: number;
    ordersPaid: number;
    ordersFailed: number;
    paymentsRecorded: number;
    /** Sum of successful Razorpay payments in the company currency. */
    amountCollected: string;
    webhooksReceived: number;
    webhooksRejected: number;
  };
}

// ───────────────────────────── Pay links ─────────────────────────────

/** `POST /invoices/:id/pay-link` */
export interface PayLinkDto {
  url: string;
  expiresAt: string;
  /** Whether the client can pay online on the page right now (set by `POST /invoices/:id/pay-link`). */
  online?: { provider: 'razorpay'; mode: RazorpayMode } | null;
  onlineUnavailableReason?: string | null;
}

// ───────────────────────────── Public pay page (no auth) ─────────────────────────────

export interface PublicPayInvoiceDto {
  company: {
    name: string;
    logoUrl: string | null;
    brandColor: string | null;
    email: string | null;
    phone: string | null;
  };
  invoice: {
    number: string;
    issueDate: string;
    dueDate: string;
    status: InvoiceStatus;
    isOverdue: boolean;
    currency: string;
    subtotal: string;
    taxTotal: string;
    total: string;
    amountPaid: string;
    balanceDue: string;
    /** First lines of the invoice (summary only). */
    items: { description: string; quantity: string; total: string }[];
    itemCount: number;
  };
  client: { name: string };
  /** True when the invoice is issued and has a balance due. */
  payable: boolean;
  /** Online checkout details, or null when the company hasn't enabled online payment. */
  online: { provider: 'razorpay'; keyId: string; mode: RazorpayMode } | null;
  /** Why online payment isn't offered for a payable invoice (null when it is, or when nothing is due). */
  onlineUnavailableReason: string | null;
  linkExpiresAt: string | null;
}

/** `POST /public/pay/:token/order` — options for Razorpay Checkout. */
export interface PublicPayOrderDto {
  orderId: string;
  keyId: string;
  /** In the currency's smallest unit (paise for INR). */
  amount: number;
  currency: string;
  companyName: string;
  description: string;
  image: string | null;
  themeColor: string | null;
  prefill: { name: string; email: string; contact: string };
}

const gatewayId = (prefix: string, label: string) =>
  z
    .string()
    .trim()
    .regex(new RegExp(`^${prefix}_[A-Za-z0-9]{6,40}$`), `Invalid ${label}`);

/** Fields Razorpay Checkout passes to the success handler. */
export const razorpayVerifySchema = z.object({
  razorpay_order_id: gatewayId('order', 'order id'),
  razorpay_payment_id: gatewayId('pay', 'payment id'),
  razorpay_signature: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{64}$/, 'Invalid signature'),
});
export type RazorpayVerifyInput = z.output<typeof razorpayVerifySchema>;

export interface PublicPayVerifyResultDto {
  /** `paid` = recorded against the invoice; `pending` = authorised by the bank, awaiting capture. */
  status: 'paid' | 'pending';
  receiptNumber: string | null;
  amount: string;
  currency: string;
  gatewayPaymentId: string;
  message: string;
}

// ───────────────────────────── Reconciliation ─────────────────────────────

export const paymentOrderListQuerySchema = listQuerySchema.pick({ page: true, pageSize: true }).extend({
  status: z.enum(PAYMENT_ORDER_STATUSES).optional(),
  invoiceId: uuidSchema.optional(),
});
export type PaymentOrderListQuery = z.output<typeof paymentOrderListQuerySchema>;

export interface PaymentOrderDto {
  id: string;
  gateway: PaymentGateway;
  gatewayOrderId: string;
  invoiceId: string;
  invoiceNumber: string;
  clientName: string | null;
  amount: string;
  currency: string;
  status: PaymentOrderStatus;
  createdAt: string;
  updatedAt: string;
  paidAt: string | null;
  payment: {
    id: string;
    receiptNumber: string | null;
    gatewayPaymentId: string | null;
    method: PaymentMethod;
    amount: string;
    status: PaymentStatus;
  } | null;
}

export interface PaymentOrderRefreshResultDto {
  order: PaymentOrderDto;
  /** Captured payments recorded by this refresh. */
  recorded: number;
  alreadyRecorded: number;
  /** Authorised but not yet captured. */
  pending: number;
  failed: number;
  message: string;
}
