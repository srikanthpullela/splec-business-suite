import { useState } from 'react';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { apiErrorMessage } from '@/lib/api';
import { Button, type ButtonProps } from '@/components/ui/button';
import { downloadFile } from '@/features/quotes/download';

/** Downloads a server-rendered PDF (authenticated) under the server's file name. */
export function DownloadPdfButton({ path, fallbackName, variant = 'outline', label = 'Download PDF' }: { path: string; fallbackName: string; variant?: ButtonProps['variant']; label?: string }) {
  const [busy, setBusy] = useState(false);
  const onClick = async () => {
    setBusy(true);
    try {
      await downloadFile(path, fallbackName);
    } catch (e) {
      toast.error('Couldn’t download the PDF', { description: apiErrorMessage(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button variant={variant} onClick={onClick} loading={busy}>
      {!busy && <Download />} {label}
    </Button>
  );
}
