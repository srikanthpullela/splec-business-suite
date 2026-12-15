import { useEffect, useRef, useState } from 'react';
import { Link, useBlocker, useNavigate, useParams, useSearchParams } from 'react-router';
import { FolderPlus } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { IDEA_TITLE_MAX } from '@splec/shared';
import { useBreadcrumb } from '@/app/layout/Breadcrumbs';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { ErrorState } from '@/components/ui/error-state';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { ForbiddenState } from '@/features/misc/ForbiddenPage';
import { ApiError, apiErrorMessage } from '@/lib/api';
import { ideaKeys, useCreateIdea, useIdea, useIdeaGroups, useUpdateIdea } from './api';
import { GroupDialog } from './components/GroupDialog';
import { MarkdownEditor } from './components/MarkdownEditor';

interface Draft {
  title: string;
  groupId: string;
  body: string;
}

const PLACEHOLDER = `What's the idea, and why now? What would it take, and what's still open?

Use markdown for structure: ## headings, **bold**, - lists, > quotes and tables. Paste or drop images.`;

/** Write a new idea (`/ideas/new`, optionally `?group=`) or edit one (`/ideas/:id/edit`). */
export default function IdeaEditorPage() {
  const { id } = useParams<{ id: string }>();
  const isEdit = !!id;
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const existing = useIdea(id);
  const groups = useIdeaGroups();
  const create = useCreateIdea();
  const update = useUpdateIdea(id ?? '');
  const [form, setForm] = useState<Draft | null>(() => (isEdit ? null : { title: '', groupId: searchParams.get('group') ?? '', body: '' }));
  const [initial, setInitial] = useState<Draft | null>(form);
  /** The version the edit started from; saving over someone else's newer save needs confirmation. */
  const [baseUpdatedAt, setBaseUpdatedAt] = useState<string | null>(null);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [newGroup, setNewGroup] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const leaving = useRef(false);
  useBreadcrumb(isEdit ? (existing.data?.title ?? null) : null);

  // Start from the idea as loaded; background refreshes must not overwrite the draft.
  useEffect(() => {
    if (!isEdit || form || !existing.data) return;
    const loaded = { title: existing.data.title, groupId: existing.data.group?.id ?? '', body: existing.data.body };
    setForm(loaded);
    setInitial(loaded);
    setBaseUpdatedAt(existing.data.updatedAt);
  }, [isEdit, form, existing.data]);

  const dirty = !!form && !!initial && (form.title !== initial.title || form.groupId !== initial.groupId || form.body !== initial.body);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const saving = create.isPending || update.isPending;
  const set = (patch: Partial<Draft>) => setForm((f) => (f ? { ...f, ...patch } : f));

  const save = async (overwrite = false) => {
    if (!form || saving || uploading) return;
    const title = form.title.trim();
    if (!title) {
      setTitleError('Give the idea a title');
      titleRef.current?.focus();
      return;
    }
    const input = { title, body: form.body, groupId: form.groupId || null };
    // An edit sends only what changed here, so saving over someone else's newer save keeps their other edits.
    const changes = {
      ...(title !== initial?.title && { title }),
      ...(form.body !== initial?.body && { body: form.body }),
      ...(form.groupId !== initial?.groupId && { groupId: form.groupId || null }),
    };
    if (isEdit && !Object.keys(changes).length) {
      leaving.current = true;
      navigate(`/ideas/${id}`, { replace: true });
      return;
    }
    try {
      const saved = isEdit
        ? await update.mutateAsync({ ...changes, ...(!overwrite && baseUpdatedAt ? { baseUpdatedAt } : {}) })
        : await create.mutateAsync(input);
      leaving.current = true;
      toast.success(isEdit ? 'Changes saved' : 'Idea shared');
      navigate(`/ideas/${saved.id}`, { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'IDEA_CHANGED') {
        setConflict(true);
        return;
      }
      const titleIssue = err instanceof ApiError ? err.fieldIssues.find((i) => i.path === 'title') : undefined;
      if (titleIssue) {
        setTitleError(titleIssue.message);
        titleRef.current?.focus();
        return;
      }
      toast.error("Couldn't save the idea", { description: apiErrorMessage(err) });
    }
  };

  const discard = () => {
    leaving.current = true;
    void qc.invalidateQueries({ queryKey: ideaKeys.detail(id!) });
    navigate(`/ideas/${id}`, { replace: true });
  };

  if (isEdit && existing.isError) return <ErrorState error={existing.error} onRetry={() => void existing.refetch()} />;
  if (isEdit && existing.data && !existing.data.canEdit) {
    return <ForbiddenState title="You can't edit this idea" description="Only its author, or a director who manages ideas, can edit it. You can still comment on it." />;
  }
  if (!form) {
    return (
      <div aria-busy className="space-y-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-[30rem] rounded-xl" />
      </div>
    );
  }

  const groupOptions = [{ value: '', label: 'No group' }, ...(groups.data?.groups ?? []).map((g) => ({ value: g.id, label: g.name }))];

  return (
    <>
      <PageHeader
        title={isEdit ? 'Edit idea' : 'New idea'}
        description={
          isEdit ? undefined : 'Write it up for the other directors. Once it is shared they can select any passage to ask about it, and discuss it below.'
        }
        actions={
          <>
            <Button variant="outline" asChild>
              <Link to={isEdit ? `/ideas/${id}` : '/ideas'}>Cancel</Link>
            </Button>
            <Button onClick={() => void save()} loading={saving} disabled={uploading}>
              {isEdit ? 'Save changes' : 'Share idea'}
            </Button>
          </>
        }
      />

      {conflict && (
        <Alert
          variant="warning"
          className="mb-4"
          title="Someone else saved this idea while you were editing"
          action={
            <div className="flex flex-wrap justify-end gap-2">
              <Button size="sm" variant="outline" onClick={discard}>
                Discard mine
              </Button>
              <Button size="sm" onClick={() => void save(true)} loading={saving}>
                Save mine anyway
              </Button>
            </div>
          }
        >
          Saving yours anyway overwrites what you changed here; the rest of their edits are kept.{' '}
          <a href={`/ideas/${id}`} target="_blank" rel="noreferrer">
            Open their version
          </a>{' '}
          in a new tab to compare.
        </Alert>
      )}

      <Card className="space-y-5 p-5 sm:p-6">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_16rem]">
          <FormField label="Title" required error={titleError ?? undefined}>
            <Input
              ref={titleRef}
              value={form.title}
              maxLength={IDEA_TITLE_MAX}
              autoFocus={!isEdit}
              placeholder="e.g. Open a second office in Pune"
              onChange={(e) => {
                set({ title: e.target.value });
                setTitleError(null);
              }}
              className="font-display text-[15px] font-semibold"
            />
          </FormField>
          <FormField
            label="Group"
            labelAside={
              <button type="button" onClick={() => setNewGroup(true)} className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                <FolderPlus className="size-3.5" /> New group
              </button>
            }
          >
            <Select value={form.groupId} onChange={(e) => set({ groupId: e.target.value })} options={groupOptions} disabled={groups.isLoading} />
          </FormField>
        </div>
        <FormField label="Details">
          <MarkdownEditor value={form.body} onChange={(body) => set({ body })} onSubmit={() => void save()} onUploadingChange={setUploading} placeholder={PLACEHOLDER} />
        </FormField>
      </Card>

      <GroupDialog open={newGroup} onOpenChange={setNewGroup} onSaved={(g) => set({ groupId: g.id })} />
      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(open) => {
          if (!open && blocker.state === 'blocked') blocker.reset();
        }}
        destructive
        title="Discard your changes?"
        description="Your changes to this idea haven't been saved."
        confirmLabel="Discard changes"
        cancelLabel="Keep editing"
        onConfirm={() => blocker.proceed?.()}
      />
    </>
  );
}
