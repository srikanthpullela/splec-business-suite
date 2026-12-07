import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  invitePortalUserSchema,
  portalAdminClientsQuerySchema,
  portalAdminProjectsQuerySchema,
  portalCommentSchema,
  updatePortalProjectSchema,
  updatePortalTaskSchema,
  type InvitePortalUser,
  type PortalAdminClientsQuery,
  type PortalAdminProjectsQuery,
  type PortalCommentInput,
  type UpdatePortalProjectInput,
  type UpdatePortalTaskInput,
} from '@splec/shared';
import { RequireAnyPermission, RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { PortalAdminService } from './portal-admin.service';

/** Who can sign in to a client's portal (staff with `portal.manage`). */
@ApiTags('Client portal (admin)')
@Controller('clients/:clientId')
@RequirePermissions('portal.manage')
export class ClientPortalUsersController {
  constructor(private readonly admin: PortalAdminService) {}

  @Get('portal-users')
  @ApiOperation({ summary: 'Portal users, pending invitations and invitable contacts of a client' })
  list(@IdParam('clientId') clientId: string) {
    return this.admin.listUsers(clientId);
  }

  @Post('portal-users')
  @ApiOperation({ summary: 'Invite someone from the client to the portal. Returns a single-use link (valid 7 days).' })
  @ApiZodBody(invitePortalUserSchema)
  invite(@IdParam('clientId') clientId: string, @ZBody(invitePortalUserSchema) body: InvitePortalUser) {
    return this.admin.invite(clientId, body);
  }

  @Delete('portal-users/:membershipId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke portal access — the user loses access immediately' })
  async revoke(@IdParam('clientId') clientId: string, @IdParam('membershipId') membershipId: string) {
    await this.admin.revokeUser(clientId, membershipId);
  }

  @Post('portal-invitations/:invitationId/resend')
  @HttpCode(200)
  @ApiOperation({ summary: 'Issue a fresh invitation link (the old one stops working) valid for 7 days' })
  resend(@IdParam('clientId') clientId: string, @IdParam('invitationId') invitationId: string) {
    return this.admin.resendInvitation(clientId, invitationId);
  }

  @Delete('portal-invitations/:invitationId')
  @HttpCode(204)
  async revokeInvitation(@IdParam('clientId') clientId: string, @IdParam('invitationId') invitationId: string) {
    await this.admin.revokeInvitation(clientId, invitationId);
  }
}

/** What clients can see: per-project and per-task portal visibility, and the client-visible discussion. */
@ApiTags('Client portal (admin)')
@Controller('portal-admin')
export class PortalAdminController {
  constructor(private readonly admin: PortalAdminService) {}

  @Get('clients')
  @RequirePermissions('portal.manage')
  @ApiOperation({ summary: 'Clients with portal user, invitation and shared-project counts' })
  @ApiZodQuery(portalAdminClientsQuerySchema)
  clients(@ZQuery(portalAdminClientsQuerySchema) q: PortalAdminClientsQuery) {
    return this.admin.listClients(q);
  }

  @Get('projects')
  @RequireAnyPermission('portal.manage', 'projects.update')
  @ApiZodQuery(portalAdminProjectsQuerySchema)
  projects(@ZQuery(portalAdminProjectsQuerySchema) q: PortalAdminProjectsQuery) {
    return this.admin.listProjects(q);
  }

  @Patch('projects/:id')
  @RequirePermissions('projects.update')
  @ApiOperation({ summary: 'Show or hide a project in its client’s portal' })
  @ApiZodBody(updatePortalProjectSchema)
  updateProject(@IdParam() id: string, @ZBody(updatePortalProjectSchema) body: UpdatePortalProjectInput) {
    return this.admin.updateProject(id, body);
  }

  @Get('tasks/:id')
  @RequireAnyPermission('tasks.update', 'portal.manage')
  task(@IdParam() id: string) {
    return this.admin.getTask(id);
  }

  @Patch('tasks/:id')
  @RequirePermissions('tasks.update')
  @ApiOperation({ summary: 'Share a task with the client (deliverable) or hide it' })
  @ApiZodBody(updatePortalTaskSchema)
  updateTask(@IdParam() id: string, @ZBody(updatePortalTaskSchema) body: UpdatePortalTaskInput) {
    return this.admin.updateTask(id, body);
  }

  @Get('tasks/:id/comments')
  @RequireAnyPermission('tasks.view_all', 'tasks.view_assigned')
  @ApiOperation({ summary: 'The client-visible discussion of a task (internal comments excluded)' })
  comments(@IdParam() id: string) {
    return this.admin.listTaskComments(id);
  }

  @Post('tasks/:id/comments')
  @RequirePermissions('tasks.comment')
  @ApiOperation({ summary: 'Reply to the client — the message is visible in their portal' })
  @ApiZodBody(portalCommentSchema)
  reply(@IdParam() id: string, @ZBody(portalCommentSchema) body: PortalCommentInput) {
    return this.admin.replyToClient(id, body.body);
  }
}
