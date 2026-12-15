import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Check } from 'lucide-react';
import { IDEA_GROUP_COLORS, ideaGroupSchema, type IdeaGroupDto } from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { applyApiErrors, FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useSaveIdeaGroup } from '../api';

type In = z.input<typeof ideaGroupSchema>;
type Out = z.output<typeof ideaGroupSchema>;

/** Create or rename a group of ideas. */
export function GroupDialog({
  open,
  onOpenChange,
  group,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  group?: IdeaGroupDto | null;
  onSaved?: (group: IdeaGroupDto) => void;
}) {
  const save = useSaveIdeaGroup();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    watch,
    setValue,
    formState: { errors },
  } = useForm<In, unknown, Out>({ resolver: zodResolver(ideaGroupSchema) });

  useEffect(() => {
    if (open) reset({ name: group?.name ?? '', description: group?.description ?? '', color: group?.color ?? IDEA_GROUP_COLORS[0] });
  }, [open, group, reset]);

  const color = watch('color');
  const onSubmit = handleSubmit((body) =>
    save.mutate(
      { id: group?.id, body },
      {
        onSuccess: (saved) => {
          toast.success(group ? 'Group updated' : `Group “${saved.name}” created`);
          onSaved?.(saved);
          onOpenChange(false);
        },
        onError: (err) => {
          if (!applyApiErrors(err, setError)) toast.error("Couldn't save the group", { description: apiErrorMessage(err) });
        },
      },
    ),
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{group ? 'Edit group' : 'New group'}</DialogTitle>
          <DialogDescription>Groups keep related ideas together, like folders. Everyone with access to ideas sees every group.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <FormField label="Name" required error={errors.name?.message}>
            <Input autoFocus placeholder="e.g. Strategy 2027" maxLength={80} {...register('name')} />
          </FormField>
          <FormField label="Description" error={errors.description?.message}>
            <Textarea rows={2} placeholder="What belongs in this group?" maxLength={500} {...register('description')} />
          </FormField>
          <FormField label="Colour" error={errors.color?.message}>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Colour">
              {IDEA_GROUP_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={color === c}
                  aria-label={c}
                  onClick={() => setValue('color', c, { shouldDirty: true })}
                  className={cn('flex size-7 items-center justify-center rounded-full ring-offset-2 ring-offset-background transition', color === c && 'ring-2 ring-ring')}
                  style={{ backgroundColor: c }}
                >
                  {color === c && <Check className="size-4 text-white" />}
                </button>
              ))}
            </div>
          </FormField>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              {group ? 'Save' : 'Create group'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
