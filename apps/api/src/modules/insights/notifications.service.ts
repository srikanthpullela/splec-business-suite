import { Injectable } from '@nestjs/common';
import type { Notification, Prisma } from '@prisma/client';
import type { NotificationDto, NotificationListQuery, Paginated } from '@splec/shared';
import { requireAuth } from '../../core/auth/auth.decorators';
import { Db } from '../../core/db/db.service';
import { notFound } from '../../core/errors/app-errors';
import { pageArgs, paginated } from '../../common/pagination';

export function toNotificationDto(n: Notification): NotificationDto {
  return {
    id: n.id,
    type: n.type,
    title: n.title,
    body: n.body,
    link: n.link,
    data: (n.data as Record<string, unknown> | null) ?? null,
    readAt: n.readAt?.toISOString() ?? null,
    createdAt: n.createdAt.toISOString(),
  };
}

/** In-app notifications for the current member. Only the recipient can see or modify them. */
@Injectable()
export class NotificationsService {
  constructor(private readonly db: Db) {}

  private mine(extra: Prisma.NotificationWhereInput = {}): Prisma.NotificationWhereInput {
    const auth = requireAuth();
    return { tenantId: auth.tenantId!, recipientId: auth.membershipId!, ...extra };
  }

  list(q: NotificationListQuery): Promise<Paginated<NotificationDto>> {
    const where = this.mine(q.unreadOnly || q.unread ? { readAt: null } : {});
    return this.db.tenant(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.notification.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], ...pageArgs(q) }),
        tx.notification.count({ where }),
      ]);
      return paginated(rows.map(toNotificationDto), total, q);
    });
  }

  async unreadCount(): Promise<{ count: number }> {
    const where = this.mine({ readAt: null });
    return { count: await this.db.tenant((tx) => tx.notification.count({ where })) };
  }

  markRead(id: string): Promise<NotificationDto> {
    const where = this.mine({ id });
    return this.db.tenant(async (tx) => {
      const n = await tx.notification.findFirst({ where });
      if (!n) throw notFound('Notification');
      if (n.readAt) return toNotificationDto(n);
      return toNotificationDto(await tx.notification.update({ where: { id: n.id }, data: { readAt: new Date() } }));
    });
  }

  async markAllRead(): Promise<{ updated: number }> {
    const where = this.mine({ readAt: null });
    const res = await this.db.tenant((tx) => tx.notification.updateMany({ where, data: { readAt: new Date() } }));
    return { updated: res.count };
  }

  async remove(id: string): Promise<void> {
    const where = this.mine({ id });
    const res = await this.db.tenant((tx) => tx.notification.deleteMany({ where }));
    if (res.count === 0) throw notFound('Notification');
  }
}
