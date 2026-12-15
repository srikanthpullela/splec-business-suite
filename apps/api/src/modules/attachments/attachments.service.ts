import { BadRequestException, Injectable } from '@nestjs/common';
import { ATTACHMENTS_PER_ITEM_MAX, assetTag, type AttachmentDto, type AttachmentType, type AttachmentUploadQuery } from '@splec/shared';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import type { AuthContext } from '../../core/context/request-context';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, forbidden, notFound } from '../../core/errors/app-errors';
import { cleanFileName, sniffAttachmentType } from '../../core/files/file-types';
import { assertStorageRoom } from '../../core/files/storage';
import { DeliveryAccess } from '../delivery/delivery-access';
import { attachmentListSelect, pendingAttachment, toAttachmentDto } from './attachment-links';

const DAY_MS = 86_400_000;
/** Files uploaded for a ticket, expense or asset that was never created are removed after this long. */
const PENDING_TTL_MS = DAY_MS;
const LOCKED_EXPENSE = new Set(['APPROVED', 'PAID']);

export interface UploadedAttachment {
  buffer: Buffer;
  originalname?: string;
}

type Item =
  | { kind: 'task'; id: string; key: string }
  | { kind: 'expense'; id: string; description: string; status: string; createdById: string | null }
  | { kind: 'asset'; id: string; number: number; name: string }
  | { kind: 'pending' };

/** Screenshots on tickets, receipts on expenses and photos or invoices on assets, stored in the database. */
@Injectable()
export class AttachmentsService {
  constructor(
    private readonly db: Db,
    private readonly access: DeliveryAccess,
    private readonly audit: AuditService,
  ) {}

  upload(file: UploadedAttachment | undefined, target: AttachmentUploadQuery): Promise<AttachmentDto> {
    const auth = requireAuth();
    if (!file?.buffer?.length) throw new BadRequestException({ message: 'Choose a file to attach', code: 'FILE_REQUIRED' });
    const type = sniffAttachmentType(file.buffer);
    if (!type) throw new BadRequestException({ message: 'Only images (PNG, JPEG, WebP, GIF) and PDFs can be attached', code: 'UNSUPPORTED_FILE' });
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      await tx.attachment.deleteMany({ where: { tenantId, ...pendingAttachment, createdAt: { lt: new Date(Date.now() - PENDING_TTL_MS) } } });
      const item = await this.itemForUpload(tx, auth, target);
      if (item.kind !== 'pending') {
        const count = await tx.attachment.count({
          where: item.kind === 'task' ? { tenantId, taskId: item.id } : item.kind === 'expense' ? { tenantId, expenseId: item.id } : { tenantId, assetId: item.id },
        });
        if (count >= ATTACHMENTS_PER_ITEM_MAX) throw conflict(`A ticket, expense or asset can hold up to ${ATTACHMENTS_PER_ITEM_MAX} files`, 'TOO_MANY_ATTACHMENTS');
      }
      await assertStorageRoom(tx, tenantId, file.buffer.length);
      const row = await tx.attachment.create({
        data: {
          tenantId,
          taskId: item.kind === 'task' ? item.id : null,
          expenseId: item.kind === 'expense' ? item.id : null,
          assetId: item.kind === 'asset' ? item.id : null,
          fileName: cleanFileName(file.originalname, type),
          contentType: type,
          size: file.buffer.length,
          data: new Uint8Array(file.buffer),
          uploadedById: auth.membershipId,
        },
        select: attachmentListSelect,
      });
      await this.record(tx, auth, item, 'added', row.id, row.fileName);
      return toAttachmentDto(auth, row, this.rights(auth, item));
    });
  }

  /** The file's bytes, for anyone who can see the ticket, expense or asset (or its uploader, before it is linked). */
  file(id: string): Promise<{ data: Buffer; contentType: AttachmentType; size: number; fileName: string }> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const row = assertFound(
        await tx.attachment.findFirst({
          where: { id, tenantId: auth.tenantId! },
          select: { data: true, contentType: true, size: true, fileName: true, taskId: true, expenseId: true, assetId: true, uploadedById: true },
        }),
        'Attachment',
      );
      const visible = row.taskId
        ? await this.canSeeTask(tx, auth, row.taskId)
        : row.expenseId
          ? auth.permissions.has('expenses.view')
          : row.assetId
            ? auth.permissions.has('assets.view')
            : row.uploadedById === auth.membershipId;
      if (!visible) throw notFound('Attachment');
      return { data: Buffer.from(row.data), contentType: row.contentType as AttachmentType, size: row.size, fileName: row.fileName };
    });
  }

  remove(id: string): Promise<void> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const row = assertFound(
        await tx.attachment.findFirst({
          where: { id, tenantId: auth.tenantId! },
          select: {
            id: true,
            fileName: true,
            uploadedById: true,
            task: { select: { id: true, number: true, project: { select: { code: true } } } },
            expense: { select: { id: true, description: true, status: true, createdById: true } },
            asset: { select: { id: true, number: true, name: true } },
          },
        }),
        'Attachment',
      );
      const mine = !!auth.membershipId && row.uploadedById === auth.membershipId;
      let item: Item = { kind: 'pending' };
      if (row.task) {
        if (!(await this.canSeeTask(tx, auth, row.task.id))) throw notFound('Attachment');
        item = { kind: 'task', id: row.task.id, key: `${row.task.project.code}-${row.task.number}` };
      } else if (row.expense) {
        if (!auth.permissions.has('expenses.view')) throw notFound('Attachment');
        item = { kind: 'expense', ...row.expense };
        if (LOCKED_EXPENSE.has(row.expense.status) && !auth.isOwner) {
          throw conflict('Files on approved or paid expenses can only be removed by the company owner', 'EXPENSE_LOCKED');
        }
      } else if (row.asset) {
        if (!auth.permissions.has('assets.view')) throw notFound('Attachment');
        item = { kind: 'asset', ...row.asset };
      } else if (!mine) {
        throw notFound('Attachment');
      }
      if (!mine && !this.rights(auth, item).manage) throw forbidden('You can only remove files you attached', 'ATTACHMENT_DELETE_FORBIDDEN');
      await tx.attachment.delete({ where: { id: row.id } });
      await this.record(tx, auth, item, 'removed', row.id, row.fileName);
    });
  }

  // ─────────────────────────── Helpers ───────────────────────────

  private async itemForUpload(tx: Tx, auth: AuthContext, target: AttachmentUploadQuery): Promise<Item> {
    if (target.taskId) {
      const task = await tx.task.findFirst({
        where: { AND: [{ id: target.taskId }, this.access.taskWhere(auth)] },
        select: { id: true, number: true, project: { select: { code: true } } },
      });
      if (!task || !this.canViewTasks(auth)) throw notFound('Task');
      if (!auth.permissions.has('tasks.update') && !auth.permissions.has('tasks.comment')) throw forbidden('You cannot add files to this ticket');
      return { kind: 'task', id: task.id, key: `${task.project.code}-${task.number}` };
    }
    if (target.expenseId) {
      if (!auth.permissions.has('expenses.view')) throw notFound('Expense');
      const expense = assertFound(
        await tx.expense.findFirst({ where: { id: target.expenseId, tenantId: auth.tenantId! }, select: { id: true, description: true, status: true, createdById: true } }),
        'Expense',
      );
      const ownPending = expense.createdById === auth.membershipId && auth.permissions.has('expenses.create') && !LOCKED_EXPENSE.has(expense.status);
      if (!auth.permissions.has('expenses.update') && !ownPending) throw forbidden('You cannot add files to this expense');
      return { kind: 'expense', ...expense };
    }
    if (target.assetId) {
      if (!auth.permissions.has('assets.view')) throw notFound('Asset');
      const asset = assertFound(
        await tx.asset.findFirst({ where: { id: target.assetId, tenantId: auth.tenantId! }, select: { id: true, number: true, name: true } }),
        'Asset',
      );
      if (!auth.permissions.has('assets.manage')) throw forbidden('You cannot add files to this asset');
      return { kind: 'asset', ...asset };
    }
    if (!['tasks.create', 'expenses.create', 'assets.manage'].some((p) => auth.permissions.has(p))) throw forbidden('You cannot upload files');
    return { kind: 'pending' };
  }

  private canViewTasks(auth: AuthContext) {
    return auth.permissions.has('tasks.view_all') || auth.permissions.has('tasks.view_assigned');
  }

  private async canSeeTask(tx: Tx, auth: AuthContext, taskId: string) {
    return this.canViewTasks(auth) && (await tx.task.count({ where: { AND: [{ id: taskId }, this.access.taskWhere(auth)] } })) > 0;
  }

  /** May delete anyone's files on the item. */
  private rights(auth: AuthContext, item: Item): { manage: boolean; own?: boolean } {
    if (item.kind === 'task') return { manage: auth.permissions.has('tasks.update') };
    if (item.kind === 'asset') return { manage: auth.permissions.has('assets.manage') };
    if (item.kind === 'expense') {
      const unlocked = !LOCKED_EXPENSE.has(item.status) || auth.isOwner;
      return { manage: auth.permissions.has('expenses.update') && unlocked, own: unlocked };
    }
    return { manage: false };
  }

  private async record(tx: Tx, auth: AuthContext, item: Item, verb: 'added' | 'removed', attachmentId: string, fileName: string) {
    if (item.kind === 'task') {
      await tx.taskActivity.create({
        data: { tenantId: auth.tenantId!, taskId: item.id, actorId: auth.membershipId, type: verb === 'added' ? 'ATTACHMENT_ADDED' : 'ATTACHMENT_REMOVED', data: { attachmentId, fileName } },
      });
    } else if (item.kind === 'expense') {
      await this.audit.record(tx, {
        action: verb === 'added' ? 'expense.attachment_added' : 'expense.attachment_removed',
        entityType: 'expense',
        entityId: item.id,
        summary: verb === 'added' ? `Attached ${fileName} to expense '${item.description}'` : `Removed ${fileName} from expense '${item.description}'`,
      });
    } else if (item.kind === 'asset') {
      const asset = `${assetTag(item.number)} '${item.name}'`;
      await this.audit.record(tx, {
        action: verb === 'added' ? 'asset.attachment_added' : 'asset.attachment_removed',
        entityType: 'asset',
        entityId: item.id,
        summary: verb === 'added' ? `Attached ${fileName} to asset ${asset}` : `Removed ${fileName} from asset ${asset}`,
      });
    }
  }
}
