import { useParams } from 'react-router';
import { useAuth } from '@/lib/auth';
import { ComingSoon } from '@/components/ui/coming-soon';
import { PageHeader } from '@/components/ui/page-header';
import { canSeeItem, findNavItemById } from '@/app/navigation';
import { ForbiddenState } from './ForbiddenPage';
import NotFoundPage from './NotFoundPage';

/** `/soon/:module` — honest placeholder for planned modules, driven by navigation.ts. */
export default function ComingSoonPage() {
  const { module = '' } = useParams();
  const { session } = useAuth();
  const item = findNavItemById(module);
  if (!item || item.status !== 'soon') return <NotFoundPage />;
  if (!canSeeItem(item, { permissions: session?.permissions ?? [], isPlatformAdmin: !!session?.user.isPlatformAdmin })) {
    return <ForbiddenState />;
  }
  return (
    <>
      <PageHeader title={item.label} description={item.description} />
      <ComingSoon
        title={item.label}
        icon={item.icon}
        phase={item.phase}
        description={
          <>
            {item.label} is planned for Phase {item.phase} and isn&apos;t available yet. Nothing here is simulated in the
            meantime — we&apos;ll switch it on once it&apos;s ready.
          </>
        }
      />
    </>
  );
}
