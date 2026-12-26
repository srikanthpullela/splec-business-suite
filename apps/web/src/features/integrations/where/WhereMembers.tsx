import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { api, apiErrorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/utils';

type MemberPage = {
  generated_at: string;
  members: { id: string; display_name: string | null; sign_in_methods: string[]; last_sign_in_at: string | null; current_activity: 'unknown' | 'recently_active' }[];
  next_cursor: string | null;
};

export function WhereMembers() {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState<MemberPage | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(Date.now);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [open]);

  function close() {
    active.current?.abort();
    active.current = null;
    setOpen(false);
    setPage(null);
    setError('');
    setLoading(false);
  }

  async function load(after?: string) {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    setPage(null);
    setError('');
    try {
      const result = await api.post<MemberPage>('/integrations/where/members/page', after ? { after } : {}, { signal: controller.signal, cache: 'no-store' });
      if (!controller.signal.aborted) setPage(result);
    } catch (err) {
      if (!controller.signal.aborted) setError(apiErrorMessage(err));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  if (!open) return <Button className="mt-4" variant="outline" size="sm" onClick={() => { setOpen(true); void load(); }}>View WHERE people</Button>;
  return <section className="mt-4 space-y-3" aria-label="WHERE people">
    <div className="flex items-center justify-between"><h3 className="font-semibold">WHERE people</h3><Button variant="outline" size="sm" onClick={close}>Close</Button></div>
    <p className="text-sm text-muted-foreground">Owner-only. Linked sign-in methods are not necessarily the most recent. Recently active means a foreground heartbeat was received within two minutes, not that someone is online now. Older or non-participating clients remain unknown; unknown does not mean offline. Last sign-in does not indicate current activity. Auth account totals may differ from profile totals.</p>
    {loading && <p>Loading WHERE people…</p>}
    {error && <div className="space-y-2 text-sm"><p role="alert">{error}</p><Button variant="outline" size="sm" onClick={() => void load()}>Retry</Button> <Link className="text-primary underline" to="/integrations/where">Configure WHERE</Link></div>}
    {page && <>
      <p className="text-sm text-muted-foreground">{now - Date.parse(page.generated_at) > 5 * 60_000 || now - Date.parse(page.generated_at) < -60_000 ? 'Stale snapshot' : 'Snapshot'} · {formatDateTime(page.generated_at)}</p>
      {page.members.length === 0 ? <p>No WHERE accounts found.</p> : <div className="overflow-x-auto"><table className="w-full text-left text-sm">
        <thead><tr><th>Name</th><th>Linked sign-in methods</th><th>Last sign-in</th><th>Current activity</th></tr></thead>
        <tbody>{page.members.map((member) => <tr key={member.id}>
          <td>{member.display_name || 'Not available'}</td>
          <td>{member.sign_in_methods.length ? member.sign_in_methods.join(', ') : 'Not available'}</td>
          <td>{member.last_sign_in_at ? formatDateTime(member.last_sign_in_at) : 'Not available'}</td>
          <td>{member.current_activity === 'recently_active' ? 'Recently active' : 'Unknown'}</td>
        </tr>)}</tbody>
      </table></div>}
      {page.next_cursor && <Button variant="outline" size="sm" onClick={() => void load(page.next_cursor!)}>Next page</Button>}
      <Button variant="outline" size="sm" onClick={() => void load()}>First page</Button>
    </>}
  </section>;
}
