import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Trash } from 'lucide-react';
import { toast } from 'sonner';
import type { ProjectDetailDto } from '@splec/shared';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { apiErrorMessage } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useDeleteProject, useUpdateProject } from '../api';
import { ProjectForm, projectDefaults } from './ProjectForm';

export function SettingsTab({ project }: { project: ProjectDetailDto }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const update = useUpdateProject(project.id);
  const del = useDeleteProject();
  const [confirm, setConfirm] = useState(false);
  const canEdit = project.canManage && can('projects.update');

  return (
    <div className="space-y-4">
      {!canEdit && <Alert variant="info">You can view these settings. Only the project manager, leads or admins can change them.</Alert>}
      <Card>
        <CardHeader>
          <CardTitle>Project details</CardTitle>
          <CardDescription>Setting the status to Completed records the completion date and notifies the team.</CardDescription>
        </CardHeader>
        <CardContent>
          <ProjectForm
            key={project.updatedAt}
            project={project}
            defaultValues={projectDefaults(project)}
            disabled={!canEdit}
            submitLabel="Save changes"
            onSubmit={async (values) => {
              const { members: _members, ...rest } = values;
              try {
                await update.mutateAsync(rest);
                toast.success('Project updated');
              } catch (e) {
                toast.error("Couldn't update the project", { description: apiErrorMessage(e) });
                throw e;
              }
            }}
          />
        </CardContent>
      </Card>

      {can('projects.delete') && (
        <Card className="border-destructive/30">
          <CardHeader>
            <CardTitle className="text-destructive">Delete project</CardTitle>
            <CardDescription>Removes the project, its board and tasks from every view. This is recorded in the audit log.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="destructive" onClick={() => setConfirm(true)}>
              <Trash /> Delete project
            </Button>
          </CardContent>
        </Card>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        destructive
        title={`Delete ${project.code} · ${project.name}?`}
        description={`${project.taskCounts.total} tasks and ${project.milestoneCounts.total} milestones will no longer be accessible.`}
        confirmLabel="Delete project"
        onConfirm={async () => {
          try {
            await del.mutateAsync(project.id);
            toast.success('Project deleted');
            navigate('/projects');
          } catch (e) {
            toast.error("Couldn't delete the project", { description: apiErrorMessage(e) });
          }
        }}
      />
    </div>
  );
}
