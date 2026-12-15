import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { toast } from 'sonner';
import {
  ASSET_CATEGORIES,
  ASSET_MANUAL_STATUSES,
  createAssetSchema,
  enumLabel,
  type AssetDetailDto,
  type AttachmentDto,
  type CreateAssetForm,
  type CreateAssetInput,
} from '@splec/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormField, applyApiErrors } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Select, enumOptions } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { apiErrorMessage } from '@/lib/api';
import { useSession } from '@/lib/auth';
import { AttachmentsField } from '@/features/attachments/components/AttachmentsField';
import { useMemberOptions } from '@/features/projects/api';
import { useSaveAsset } from '../api';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit this asset; add a new one when absent. */
  asset?: AssetDetailDto | null;
  onSaved?: (asset: AssetDetailDto) => void;
}

const blank = (): CreateAssetForm => ({
  name: '',
  category: 'LAPTOP',
  status: 'IN_STOCK',
  brand: '',
  model: '',
  serialNumber: '',
  location: '',
  purchaseDate: '',
  purchaseCost: '',
  vendor: '',
  warrantyUntil: '',
  notes: '',
  assignedToId: '',
});

/** Add or edit an asset. Handing it over and taking it back happen in the asset's drawer. */
export function AssetDialog({ open, onOpenChange, asset, onSaved }: Props) {
  const save = useSaveAsset();
  const members = useMemberOptions();
  const currency = useSession().tenant?.currency ?? 'INR';
  const [files, setFiles] = useState<AttachmentDto[]>([]);
  const [uploading, setUploading] = useState(false);
  const editing = !!asset;
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateAssetForm, unknown, CreateAssetInput>({ resolver: zodResolver(createAssetSchema), defaultValues: blank() });

  useEffect(() => {
    if (!open) return;
    setFiles([]);
    reset(
      asset
        ? {
            name: asset.name,
            category: asset.category,
            status: asset.status === 'ASSIGNED' ? undefined : asset.status,
            brand: asset.brand ?? '',
            model: asset.model ?? '',
            serialNumber: asset.serialNumber ?? '',
            location: asset.location ?? '',
            purchaseDate: asset.purchaseDate ?? '',
            purchaseCost: asset.purchaseCost ?? '',
            vendor: asset.vendor ?? '',
            warrantyUntil: asset.warrantyUntil ?? '',
            notes: asset.notes ?? '',
          }
        : blank(),
    );
  }, [open, asset, reset]);

  const holder = watch('assignedToId');
  const assigned = editing ? asset.status === 'ASSIGNED' : !!holder;

  const onSubmit = handleSubmit(async (v) => {
    const { assignedToId, status, ...fields } = v;
    const body = editing
      ? { ...fields, ...(asset.status !== 'ASSIGNED' && status && { status }) }
      : { ...fields, status: assignedToId ? undefined : status, assignedToId: assignedToId || null, attachmentIds: files.map((f) => f.id) };
    try {
      const saved = await save.mutateAsync({ id: asset?.id, body });
      toast.success(editing ? `${saved.tag} updated` : `${saved.tag} added`, { description: saved.name });
      onOpenChange(false);
      onSaved?.(saved);
    } catch (e) {
      if (!applyApiErrors(e, setError)) toast.error("Couldn't save the asset", { description: apiErrorMessage(e) });
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{editing ? `Edit ${asset.tag}` : 'Add an asset'}</DialogTitle>
          <DialogDescription>
            {editing ? asset.name : (
              <>
                A laptop, phone, licence or anything else the company owns. It gets the next tag automatically, like{' '}
                <span className="whitespace-nowrap font-mono">AST-0001</span>.
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Name" required error={errors.name?.message} className="sm:col-span-2">
              <Input {...register('name')} placeholder="e.g. MacBook Pro 14 (M3)" autoFocus={!editing} />
            </FormField>
            <FormField label="Category" required error={errors.category?.message}>
              <Select {...register('category')} options={enumOptions(ASSET_CATEGORIES, enumLabel)} />
            </FormField>
            {!editing && (
              <FormField label="Give it to" error={errors.assignedToId?.message} description="Optional. You can hand it over later.">
                <Select {...register('assignedToId')} placeholder="Nobody yet" options={members.options.map((m) => ({ value: m.membershipId, label: m.name }))} />
              </FormField>
            )}
            {!assigned && (
              <FormField label="Status" error={errors.status?.message}>
                <Select {...register('status')} options={enumOptions(ASSET_MANUAL_STATUSES, enumLabel)} />
              </FormField>
            )}
            <FormField label="Brand" error={errors.brand?.message}>
              <Input {...register('brand')} placeholder="e.g. Apple" />
            </FormField>
            <FormField label="Model" error={errors.model?.message}>
              <Input {...register('model')} placeholder="e.g. A2992" />
            </FormField>
            <FormField label="Serial number" error={errors.serialNumber?.message}>
              <Input {...register('serialNumber')} autoComplete="off" />
            </FormField>
            <FormField label="Location" error={errors.location?.message}>
              <Input {...register('location')} placeholder="e.g. Hyderabad office" />
            </FormField>
            <FormField label="Purchase date" error={errors.purchaseDate?.message}>
              <Input type="date" {...register('purchaseDate')} />
            </FormField>
            <FormField label={`Purchase cost (${asset?.currency ?? currency})`} error={errors.purchaseCost?.message}>
              <Input type="number" inputMode="decimal" step="0.01" min="0" {...register('purchaseCost')} />
            </FormField>
            <FormField label="Vendor" error={errors.vendor?.message}>
              <Input {...register('vendor')} placeholder="Where it was bought" />
            </FormField>
            <FormField label="Warranty until" error={errors.warrantyUntil?.message}>
              <Input type="date" {...register('warrantyUntil')} />
            </FormField>
          </div>
          <FormField label="Notes" error={errors.notes?.message}>
            <Textarea rows={2} {...register('notes')} placeholder="Accessories, licence keys location, condition…" />
          </FormField>
          {!editing && (
            <div className="space-y-1.5">
              <p className="text-sm font-medium">Photos and documents</p>
              <AttachmentsField
                attachments={files}
                canAdd
                onAdded={(a) => setFiles((list) => [...list, a])}
                onRemoved={(id) => setFiles((list) => list.filter((f) => f.id !== id))}
                onUploadingChange={setUploading}
                emptyText="No files attached."
              />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={isSubmitting} disabled={uploading}>
              {editing ? 'Save changes' : 'Add asset'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
