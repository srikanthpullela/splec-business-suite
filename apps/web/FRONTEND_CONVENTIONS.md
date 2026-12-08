# Elqyra web — frontend conventions

Stack: React 19 · react-router 7 · React Query 5 · react-hook-form + zod 4 · Tailwind 4 (tokens in `src/index.css`) · Radix (`radix-ui`) · sonner · lucide-react.
Imports: `@/…` → `apps/web/src`, `@splec/shared` → shared TS source. Commands (from repo root): `npm run typecheck|test|build -w @splec/web`.

## Adding a page
1. Replace the placeholder in `src/features/<module>/<Name>Page.tsx` (default export). Routes already exist in `src/app/router.tsx`
   (lazy-loaded, wrapped in `RequirePermission` using permissions from `src/app/navigation.ts`). New route? Add it to `appRoutes` via `page(Lazy, perms)`.
2. Sidebar, breadcrumbs, command palette and `document.title` all derive from `navigation.ts` — add/flip items there (`status: 'live' | 'soon'`).
3. Page skeleton: `<PageHeader title description actions />` then content. The layout already gives max-width + padding.
4. Detail pages: `useBreadcrumb(entity?.name)` (from `@/app/layout/Breadcrumbs`) replaces the "Details" crumb.
5. Quick-create from ⌘K uses `?new=1` (e.g. `/projects?new=1`) — open your create Sheet/Dialog when present.

## API hooks (`src/features/<module>/api.ts`)
```ts
export const projectKeys = { all: ['projects'] as const, list: (p: ListParams) => ['projects', p] as const, detail: (id: string) => ['projects', id] as const };
export function useProjects(params: ListParams) {
  return useQuery({ queryKey: projectKeys.list(params), queryFn: ({ signal }) => api.get<Paginated<Project>>('/projects', { query: { ...params }, signal }), placeholderData: keepPreviousData });
}
export function useCreateProject() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (b: CreateProjectInput) => api.post<Project>('/projects', b), onSuccess: () => qc.invalidateQueries({ queryKey: projectKeys.all }) });
}
```
- `api.get/post/put/patch/delete<T>(path, body?, { query, signal })` (`@/lib/api`) — path is relative to `/api/v1`. Handles bearer token, one single-flight refresh on 401, and throws `ApiError {status, code, message, details, requestId, fieldIssues}`.
- `apiErrorMessage(err)` for toasts/alerts. Status 0 = network error. 4xx are not retried by React Query.
- URL-synced list state: `const { params, setPage, setPageSize, setSearch, setSort, filter, setFilter } = useListParams()` (`@/lib/hooks`). Also `useDebouncedValue`, `useLocalStorage`, `useMediaQuery`.
- Switching company clears the whole query cache — never key data by tenant manually.

## UI kit (`@/components/ui/<file>`)
| file | exports / key props |
|---|---|
| button | `Button` variant `default|secondary|outline|ghost|destructive|link`, size `sm|md|lg|icon|icon-sm`, `loading`, `asChild` |
| input / textarea / label | `Input` (`leading`, `trailing` adornments), `Textarea`, `Label` |
| select | native `Select` (`options`, `placeholder`; works with `register`), `enumOptions(VALUES, enumLabel)` |
| checkbox / switch | Radix `Checkbox`, `Switch` (`checked`, `onCheckedChange`) |
| badge | `Badge` variant `default|primary|secondary|outline|neutral|success|warning|danger|info`, `dot`; `StatusBadge status="IN_PROGRESS"` |
| card | `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter` |
| dialog | `Dialog`, `DialogContent size="sm|md|lg|xl"`, `DialogHeader/Title/Description/Footer` |
| sheet | `Sheet`, `SheetContent side size`, `SheetHeader/Title/Description/Body/Footer` — detail drawers |
| dropdown-menu / popover / tooltip / tabs | shadcn-style wrappers; `Tooltip content side`; `TabsList variant="underline|pill"` |
| avatar | `Avatar name src size="xs..xl" shape seed`, `AvatarGroup people max` |
| table / data-table | primitives; `DataTable` (below), `Pagination` |
| empty-state / error-state | `EmptyState icon title description action compact`, `ErrorState error onRetry compact` |
| page-header / stat-card | `PageHeader title description actions meta breadcrumbs`; `StatCard label value icon delta trend invertTrend hint loading unavailable unavailableReason` |
| form-field | `FormField label error description required labelAside`, `FieldError`, `errorAt(errors,'a.b')`, `applyApiErrors(err, setError)` |
| confirm-dialog | `ConfirmDialog open onOpenChange title description destructive onConfirm` (async-aware) |
| alert / spinner / skeleton / kbd / separator | `Alert variant title action`, `Spinner`, `PageSpinner`, `Skeleton`, `Kbd`, `Separator` |
| coming-soon | `ComingSoon title phase icon` (honest copy, no fake data), `ModulePlaceholder` |

## DataTable
```tsx
const { params, setPage, setPageSize, setSort } = useListParams();
const q = useProjects(params);
<DataTable
  label="Projects" data={q.data} loading={q.isLoading || q.isFetching} error={q.error} onRetry={q.refetch}
  getRowId={(p) => p.id} onRowClick={(p) => navigate(`/projects/${p.id}`)}
  sort={params.sort} onSortChange={setSort} onPageChange={setPage} onPageSizeChange={setPageSize}
  emptyState={<EmptyState title="No projects yet" action={<Button>New project</Button>} />}
  columns={[
    { id: 'name', header: 'Name', sortable: true, cell: (p) => <span className="font-medium">{p.name}</span> },
    { id: 'status', header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
    { id: 'budget', header: 'Budget', align: 'right', hideOnMobile: true, cell: (p) => formatCurrency(p.budget) },
  ]}
/>
```
`data` accepts `Paginated<T>` (shows pagination) or `T[]`. Sort is `field` / `-field`.

## Forms
```tsx
type In = z.input<typeof createProjectSchema>; type Out = z.output<typeof createProjectSchema>;
const { register, handleSubmit, setError, formState: { errors, isSubmitting } } = useForm<In, unknown, Out>({ resolver: zodResolver(createProjectSchema), defaultValues });
const onSubmit = handleSubmit((v) => create.mutateAsync(v).then(() => toast.success('Project created')).catch((e) => {
  if (!applyApiErrors(e, setError)) toast.error("Couldn't create project", { description: apiErrorMessage(e) });
}));
<FormField label="Name" required error={errors.name?.message}><Input {...register('name')} /></FormField>
```
Always use the shared zod schema from `@splec/shared`; `FormField` wires `id`/`aria-invalid`/`aria-describedby` into its single child.
Nested forms split across components: `FormProvider` + `useFormContext` (see `features/auth/components/CompanyFields.tsx`).

## Permissions
- `const { can, session } = useAuth(); can('projects.create', 'projects.update')` (any-of). `usePermission(...)`, `<Can perms={['invoices.issue']}>…</Can>`.
- Route-level 403 is automatic. Hide actions the user can't perform; the API still enforces.
- `useSession()` returns the non-null `AuthSession` inside the app shell (tenant, membership, subscription, `tenant.isDemo`).

## Feedback & formatting
- Toasts: `import { toast } from 'sonner'` → `toast.success(title, { description })`, `toast.error(...)`.
- Loading → `Skeleton`s shaped like content; empty → `EmptyState`; failure → `ErrorState` with retry. Never invent data — use `StatCard unavailable`.
- `@/lib/utils`: `cn`, `formatCurrency(amount, currency='INR', locale='en-IN')` (decimal strings ok), `formatCompactCurrency`, `formatNumber`, `formatDate(v, 'd MMM yyyy')`, `formatDateTime`, `formatRelative`, `initials`, `fullName`, `pluralize`. Use `session.tenant.currency` for money.
- Enum text: `enumLabel(value)` from `@splec/shared`; colours via `StatusBadge` (extend `STATUS_VARIANTS` in `badge.tsx`).

## Detail drawers (Sheet)
```tsx
const [sp, setSp] = useSearchParams(); const id = sp.get('lead');
<Sheet open={!!id} onOpenChange={(o) => !o && setSp((p) => { p.delete('lead'); return p; })}>
  <SheetContent size="lg"><SheetHeader><SheetTitle>{lead?.name}</SheetTitle></SheetHeader><SheetBody>…</SheetBody><SheetFooter>…</SheetFooter></SheetContent>
</Sheet>
```
Keep the open entity in the URL so drawers are linkable and survive reloads.

## Styling
Semantic tokens only (`bg-background`, `bg-card`, `bg-subtle`, `text-muted-foreground`, `border-border`, `bg-primary`, `bg-primary-soft text-primary-soft-foreground`, `text-success|warning|destructive|info`, `chart-1..5` for Recharts via `var(--chart-1)`).
Radius `rounded-lg` controls / `rounded-xl` cards; `shadow-xs` default; dark mode is automatic (`.dark` on `<html>`).
