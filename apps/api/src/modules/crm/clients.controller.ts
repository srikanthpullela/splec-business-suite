import { Controller, Delete, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  clientContactSchema,
  clientListQuerySchema,
  createClientSchema,
  crmActivityListQuerySchema,
  crmActivitySchema,
  updateClientContactSchema,
  updateClientSchema,
  type ClientContactInput,
  type ClientListQuery,
  type CreateClientInput,
  type CrmActivityInput,
  type CrmActivityListQuery,
  type UpdateClientContactInput,
  type UpdateClientInput,
} from '@splec/shared';
import { RequirePermissions } from '../../core/auth/auth.decorators';
import { ApiZodBody, ApiZodQuery, IdParam, ZBody, ZQuery } from '../../core/validation/zod';
import { ClientsService } from './clients.service';

@ApiTags('CRM · Clients')
@Controller('clients')
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  @RequirePermissions('clients.view')
  @ApiZodQuery(clientListQuerySchema)
  list(@ZQuery(clientListQuerySchema) q: ClientListQuery) {
    return this.clients.list(q);
  }

  @Post()
  @RequirePermissions('clients.create')
  @ApiZodBody(createClientSchema)
  create(@ZBody(createClientSchema) body: CreateClientInput) {
    return this.clients.create(body);
  }

  @Get(':id')
  @RequirePermissions('clients.view')
  @ApiOperation({ summary: 'Client detail with primary contact and billing stats' })
  get(@IdParam() id: string) {
    return this.clients.get(id);
  }

  @Patch(':id')
  @RequirePermissions('clients.update')
  @ApiZodBody(updateClientSchema)
  update(@IdParam() id: string, @ZBody(updateClientSchema) body: UpdateClientInput) {
    return this.clients.update(id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('clients.delete')
  async remove(@IdParam() id: string) {
    await this.clients.remove(id);
  }

  @Get(':id/contacts')
  @RequirePermissions('clients.view')
  contacts(@IdParam() id: string) {
    return this.clients.listContacts(id);
  }

  @Post(':id/contacts')
  @RequirePermissions('clients.update')
  @ApiZodBody(clientContactSchema)
  addContact(@IdParam() id: string, @ZBody(clientContactSchema) body: ClientContactInput) {
    return this.clients.createContact(id, body);
  }

  @Patch(':id/contacts/:contactId')
  @RequirePermissions('clients.update')
  @ApiZodBody(updateClientContactSchema)
  updateContact(@IdParam() id: string, @IdParam('contactId') contactId: string, @ZBody(updateClientContactSchema) body: UpdateClientContactInput) {
    return this.clients.updateContact(id, contactId, body);
  }

  @Delete(':id/contacts/:contactId')
  @HttpCode(204)
  @RequirePermissions('clients.update')
  async removeContact(@IdParam() id: string, @IdParam('contactId') contactId: string) {
    await this.clients.removeContact(id, contactId);
  }

  @Get(':id/activities')
  @RequirePermissions('clients.view')
  @ApiZodQuery(crmActivityListQuerySchema)
  activities(@IdParam() id: string, @ZQuery(crmActivityListQuerySchema) q: CrmActivityListQuery) {
    return this.clients.listActivities(id, q);
  }

  @Post(':id/activities')
  @RequirePermissions('clients.update')
  @ApiZodBody(crmActivitySchema)
  addActivity(@IdParam() id: string, @ZBody(crmActivitySchema) body: CrmActivityInput) {
    return this.clients.addActivity(id, body);
  }
}
