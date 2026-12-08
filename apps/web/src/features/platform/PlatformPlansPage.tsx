import { useEffect, useMemo, useState } from 'react';
import { Crown } from 'lucide-react';
import { toast } from 'sonner';
import { updatePlanSchema, type PlanDto, type PlanLimits } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage, isApiError } from '@/lib/api';
import { usePlatformPlans, useUpdatePlan } from './api';

const LIMIT_FIELDS: { key: keyof PlanLimits; label: string }[] = [
  { key: 'employees', label: 'Team members' },
  { key: 'projects', label: 'Active projects' },
  { key: 'integrations', label: 'Integrations' },
  { key: 'storageGb', label: 'Storage (GB)' },
];

interface Draft {
  name: string;
  description: string;
  priceMonthly: string;
  priceYearly: string;
  limits: Record<keyof PlanLimits, string>;
  highlights: string;
  isPublic: boolean;
}

const toDraft = (p: PlanDto): Draft => ({
  name: p.name,
  description: p.description ?? '',
  priceMonthly: p.priceMonthly ?? '',
  priceYearly: p.priceYearly ?? '',
  limits: {
    employees: p.limits.employees?.toString() ?? '',
    projects: p.limits.projects?.toString() ?? '',
    integrations: p.limits.integrations?.toString() ?? '',
    storageGb: p.limits.storageGb?.toString() ?? '',
  },
  highlights: p.highlights.join('\n'),
  isPublic: p.isPublic,
});

const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

function PlanEditor({ plan }: { plan: PlanDto }) {
  const update = useUpdatePlan();
  const initial = useMemo(() => toDraft(plan), [plan]);
  const [draft, setDraft] = useState<Draft>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useEffect(() => setDraft(initial), [initial]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));

  const save = async () => {
    const body = {
      name: draft.name,
      description: draft.description,
      priceMonthly: numOrNull(draft.priceMonthly),
      priceYearly: numOrNull(draft.priceYearly),
      limits: Object.fromEntries(LIMIT_FIELDS.map((f) => [f.key, numOrNull(draft.limits[f.key])])) as unknown as PlanLimits,
      highlights: draft.highlights.split('\n').map((h) => h.trim()).filter(Boolean),
      isPublic: draft.isPublic,
    };
    const parsed = updatePlanSchema.safeParse(body);
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message])));
      return;
    }
    setErrors({});
    try {
      await update.mutateAsync({ id: plan.id, ...body });
      toast.success(`${draft.name} plan saved`);
    } catch (e) {
      const issues = isApiError(e) ? e.fieldIssues.filter((i) => i.path) : [];
      if (issues.length) setErrors(Object.fromEntries(issues.map((i) => [i.path, i.message])));
      else toast.error("Couldn't save plan", { description: apiErrorMessage(e) });
    }
  };

  return (
    <Card className="flex flex-col">
      <CardHeader className="flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          {plan.key === 'enterprise' && <Crown className="size-4 text-warning" />}
          {plan.name}
          <code className="text-xs font-normal text-muted-foreground">{plan.key}</code>
        </CardTitle>
        {!draft.isPublic && <Badge variant="neutral">Hidden</Badge>}
      </CardHeader>
      <CardContent className="flex-1 space-y-4">
        <FormField label="Name" error={errors.name}>
          <Input value={draft.name} onChange={(e) => set('name', e.target.value)} />
        </FormField>
        <FormField label="Description" error={errors.description}>
          <Textarea rows={2} value={draft.description} onChange={(e) => set('description', e.target.value)} />
        </FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField label="Monthly (₹)" error={errors.priceMonthly} description="Blank = custom pricing">
            <Input type="number" min={0} step="1" value={draft.priceMonthly} onChange={(e) => set('priceMonthly', e.target.value)} />
          </FormField>
          <FormField label="Yearly (₹)" error={errors.priceYearly} description="Blank = custom pricing">
            <Input type="number" min={0} step="1" value={draft.priceYearly} onChange={(e) => set('priceYearly', e.target.value)} />
          </FormField>
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Limits <span className="font-normal text-muted-foreground">(blank = unlimited)</span></legend>
          <div className="grid grid-cols-2 gap-3">
            {LIMIT_FIELDS.map((f) => (
              <FormField key={f.key} label={f.label} error={errors[`limits.${f.key}`]}>
                <Input
                  type="number"
                  min={0}
                  step="1"
                  placeholder="Unlimited"
                  value={draft.limits[f.key]}
                  onChange={(e) => set('limits', { ...draft.limits, [f.key]: e.target.value })}
                />
              </FormField>
            ))}
          </div>
        </fieldset>
        <FormField label="Highlights" description="One per line (max 12)" error={errors.highlights ?? Object.entries(errors).find(([k]) => k.startsWith('highlights.'))?.[1]}>
          <Textarea rows={4} value={draft.highlights} onChange={(e) => set('highlights', e.target.value)} />
        </FormField>
        <label className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2 text-sm">
          <span>
            <span className="font-medium">Public</span>
            <span className="block text-xs text-muted-foreground">Shown on the plans page to companies</span>
          </span>
          <Switch checked={draft.isPublic} onCheckedChange={(c) => set('isPublic', c)} disabled={plan.key === 'free'} />
        </label>
        {errors[''] && <p className="text-sm text-destructive">{errors['']}</p>}
      </CardContent>
      <CardFooter className="justify-end gap-2">
        <Button variant="ghost" disabled={!dirty || update.isPending} onClick={() => (setDraft(initial), setErrors({}))}>
          Reset
        </Button>
        <Button disabled={!dirty} loading={update.isPending} onClick={save}>
          Save changes
        </Button>
      </CardFooter>
    </Card>
  );
}

export default function PlatformPlansPage() {
  const q = usePlatformPlans();
  return (
    <div className="space-y-6">
      <PageHeader title="Plans" description="Pricing and limits for Elqyra plans. Changes apply to every company on the plan immediately." />
      <Alert variant="info">
        Prices are list prices in INR shown on the Subscription page. Online plan payments are not live yet — plan changes for paid plans are applied manually from Tenants.
      </Alert>
      {q.error ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-[36rem] rounded-xl" />
          ))}
        </div>
      ) : !q.data?.length ? (
        <EmptyState icon={Crown} title="No plans configured" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
          {q.data.map((p) => (
            <PlanEditor key={p.id} plan={p} />
          ))}
        </div>
      )}
    </div>
  );
}
