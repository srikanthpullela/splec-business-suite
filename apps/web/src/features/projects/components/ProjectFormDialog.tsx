import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCreateProject } from '../api';
import { ProjectForm, projectDefaults } from './ProjectForm';

export function ProjectFormDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const create = useCreateProject();
  const navigate = useNavigate();
  const { session } = useAuth();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>Set up the essentials — you can add the team, milestones and tasks next.</DialogDescription>
        </DialogHeader>
        {open && (
          <ProjectForm
            defaultValues={projectDefaults(undefined, session?.membership?.id)}
            submitLabel="Create project"
            onCancel={() => onOpenChange(false)}
            footerClassName="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"
            onSubmit={async (values) => {
              try {
                const p = await create.mutateAsync({ ...values, code: values.code || undefined });
                toast.success(`Project ${p.code} created`, { description: p.name });
                onOpenChange(false);
                navigate(`/projects/${p.id}`);
              } catch (e) {
                toast.error("Couldn't create the project", { description: apiErrorMessage(e) });
                throw e;
              }
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
