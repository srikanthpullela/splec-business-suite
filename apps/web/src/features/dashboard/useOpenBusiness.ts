import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';

export function useOpenBusiness() {
  const { session, switchTenant } = useAuth();
  const navigate = useNavigate();
  const [opening, setOpening] = useState<string | null>(null);

  const open = async (tenantId: string, name: string) => {
    if (!session || opening) return;
    setOpening(tenantId);
    try {
      const target = tenantId === session.tenant?.id ? session : await switchTenant(tenantId);
      if (target.tenant?.status === 'SUSPENDED' || target.tenant?.status === 'CANCELLED') {
        toast.error(`${name} is unavailable`, { description: 'This business account is suspended or cancelled.' });
        navigate('/businesses');
      } else if (target.permissions.includes('dashboard.view')) {
        navigate('/dashboard');
      } else {
        toast.info(`Dashboard access is not available in ${name}`, { description: 'Ask a company administrator for dashboard permission.' });
        navigate('/');
      }
    } catch (error) {
      toast.error("Couldn't open this business", { description: apiErrorMessage(error) });
    } finally {
      setOpening(null);
    }
  };
  return { open, opening };
}
