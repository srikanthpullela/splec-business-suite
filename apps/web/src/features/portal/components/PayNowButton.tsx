import { CreditCard } from 'lucide-react';
import { toast } from 'sonner';
import { apiErrorMessage } from '@/lib/api';
import { Button, type ButtonProps } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/tooltip';
import { usePayLink } from '../api';
import { isSafeExternalUrl, usePortal } from '../lib';

/**
 * "Pay now": fetches the invoice's payment link and opens it in a new tab. The tab is opened
 * synchronously on click (so pop-up blockers allow it) and pointed at the link once it arrives.
 */
export function PayNowButton({
  invoiceId,
  label = 'Pay now',
  size = 'sm',
  variant = 'default',
  className,
}: {
  invoiceId: string;
  label?: string;
  size?: ButtonProps['size'];
  variant?: ButtonProps['variant'];
  className?: string;
}) {
  const me = usePortal();
  const pay = usePayLink();

  if (!me.features.onlinePayments) {
    const contact = me.company.email ?? me.company.phone;
    return (
      <Tooltip content={`Online payment isn’t set up yet${contact ? ` — contact ${me.company.name} at ${contact}` : ''}.`}>
        <span className={className} tabIndex={0}>
          <Button size={size} variant={variant} disabled className="w-full">
            <CreditCard /> {label}
          </Button>
        </span>
      </Tooltip>
    );
  }

  const onClick = async () => {
    const tab = window.open('', '_blank');
    try {
      const { url } = await pay.mutateAsync(invoiceId);
      if (!isSafeExternalUrl(url)) throw new Error('The payment link is invalid. Please contact us.');
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        window.location.assign(url);
      }
    } catch (err) {
      tab?.close();
      toast.error('Couldn’t start the payment', { description: apiErrorMessage(err) });
    }
  };

  return (
    <Button size={size} variant={variant} className={className} onClick={onClick} loading={pay.isPending}>
      {!pay.isPending && <CreditCard />} {label}
    </Button>
  );
}
