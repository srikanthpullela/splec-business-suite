import { RAZORPAY_CHECKOUT_SCRIPT_URL } from '@splec/shared';

// Minimal typings for Razorpay Checkout (https://checkout.razorpay.com/v1/checkout.js). Card / UPI details are
// entered inside Razorpay's own frame — they never touch Elqyra.

export interface RazorpaySuccessResponse {
  razorpay_payment_id: string;
  razorpay_order_id: string;
  razorpay_signature: string;
}

export interface RazorpayFailureResponse {
  error?: {
    code?: string;
    description?: string;
    reason?: string;
    metadata?: { order_id?: string; payment_id?: string };
  };
}

export interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description?: string;
  image?: string;
  order_id: string;
  prefill?: { name?: string; email?: string; contact?: string };
  theme?: { color?: string };
  handler: (response: RazorpaySuccessResponse) => void;
  modal?: { ondismiss?: () => void; confirm_close?: boolean; escape?: boolean };
  retry?: { enabled: boolean; max_count?: number };
}

export interface RazorpayCheckoutInstance {
  open(): void;
  close(): void;
  on(event: 'payment.failed', handler: (response: RazorpayFailureResponse) => void): void;
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => RazorpayCheckoutInstance;
  }
}

let loading: Promise<void> | null = null;

/** Loads Razorpay Checkout once, on demand (the app's CSP allows checkout.razorpay.com). */
export function loadRazorpayCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = RAZORPAY_CHECKOUT_SCRIPT_URL;
    script.async = true;
    script.onload = () =>
      window.Razorpay ? resolve() : reject(new Error('Razorpay Checkout did not start'));
    script.onerror = () => {
      script.remove();
      reject(
        new Error(
          "Couldn't load the secure payment window. Check your connection or disable content blockers, then try again.",
        ),
      );
    };
    document.head.appendChild(script);
  }).catch((err: unknown) => {
    loading = null;
    throw err;
  });
  return loading;
}
