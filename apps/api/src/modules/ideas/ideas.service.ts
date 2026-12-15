import { BadRequestException, Injectable, PayloadTooLargeException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  ideaImageIds,
  ideaImageUrl,
  markdownExcerpt,
  type CreateIdeaCommentInput,
  type CreateIdeaInput,
  type IdeaCommentDto,
  type IdeaDto,
  type IdeaGroupDto,
  type IdeaGroupInput,
  type IdeaGroupsDto,
  type IdeaImageDto,
  type IdeaImageType,
  type IdeaListQuery,
  type IdeaSummaryDto,
  type Paginated,
  type UpdateIdeaGroupInput,
  type UpdateIdeaInput,
} from '@splec/shared';
import { memberInclude, toMemberRef } from '../../common/members';
import { orderBy, pageArgs, paginated } from '../../common/pagination';
import { AuditService } from '../../core/audit/audit.service';
import { requireAuth } from '../../core/auth/auth.decorators';
import type { AuthContext } from '../../core/context/request-context';
import { Db, type Tx } from '../../core/db/db.service';
import { assertFound, conflict, forbidden, notFound } from '../../core/errors/app-errors';
import { EventsService } from '../../core/events/events.service';
import { sniffImageType } from './idea-images';

const DAY_MS = 86_400_000;
/** Idea images live in the database; keep one company from filling it. */
export const IDEA_IMAGE_TENANT_QUOTA_BYTES = 200 * 1024 * 1024;
/** Uploaded images not saved into any idea or comment within this time are removed. */
const ORPHAN_IMAGE_TTL_MS = 7 * DAY_MS;

const groupInclude = { createdBy: { include: memberInclude } } as const;
const ideaInclude = {
  group: { select: { id: true, name: true, color: true } },
  author: { include: memberInclude },
} as const;
const ideaDetailInclude = { ...ideaInclude, updatedBy: { include: memberInclude } } as const;
const commentInclude = { author: { include: memberInclude }, resolvedBy: { include: memberInclude } } as const;

type GroupRow = Prisma.IdeaGroupGetPayload<{ include: typeof groupInclude }>;
type IdeaRow = Prisma.IdeaGetPayload<{ include: typeof ideaInclude }>;
type IdeaDetailRow = Prisma.IdeaGetPayload<{ include: typeof ideaDetailInclude }>;
type CommentRow = Prisma.IdeaCommentGetPayload<{ include: typeof commentInclude }>;
type CommentCounts = { all: Map<string, number>; open: Map<string, number> };

export interface UploadedImage {
  buffer: Buffer;
  size: number;
}

/** Ideas: markdown ideas in groups, Word-style threads on passages of the text, discussion comments, images. */
@Injectable()
export class IdeasService {
  constructor(
    private readonly db: Db,
    private readonly audit: AuditService,
    private readonly events: EventsService,
  ) {}

  // ─────────────────────────── Groups ───────────────────────────

  groups(): Promise<IdeaGroupsDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const groups = await tx.ideaGroup.findMany({ where: { tenantId }, include: groupInclude });
      const counts = await tx.idea.groupBy({ by: ['groupId'], where: { tenantId }, _count: { _all: true } });
      const byGroup = new Map(counts.map((c) => [c.groupId, c._count._all]));
      return {
        groups: groups
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
          .map((g) => this.groupDto(auth, g, byGroup.get(g.id) ?? 0)),
        totalIdeas: counts.reduce((n, c) => n + c._count._all, 0),
        ungroupedIdeas: byGroup.get(null) ?? 0,
      };
    });
  }

  createGroup(input: IdeaGroupInput): Promise<IdeaGroupDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      await this.assertGroupNameFree(tx, tenantId, input.name);
      const group = await tx.ideaGroup.create({
        data: { tenantId, name: input.name, description: input.description ?? null, color: input.color ?? null, createdById: auth.membershipId },
        include: groupInclude,
      });
      await this.audit.record(tx, { action: 'idea_group.created', entityType: 'idea_group', entityId: group.id, summary: `Created idea group "${group.name}"` });
      return this.groupDto(auth, group, 0);
    });
  }

  updateGroup(id: string, input: UpdateIdeaGroupInput): Promise<IdeaGroupDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const group = assertFound(await tx.ideaGroup.findFirst({ where: { id, tenantId } }), 'Idea group');
      this.assertCanEditGroup(auth, group);
      if (input.name !== undefined && input.name.toLowerCase() !== group.name.toLowerCase()) await this.assertGroupNameFree(tx, tenantId, input.name, id);
      const data = {
        ...(input.name !== undefined && { name: input.name }),
        ...(input.description !== undefined && { description: input.description }),
        ...(input.color !== undefined && { color: input.color }),
      };
      const updated = await tx.ideaGroup.update({ where: { id }, data, include: groupInclude });
      const changes = AuditService.diff({ name: group.name, description: group.description, color: group.color }, data);
      if (Object.keys(changes).length) {
        await this.audit.record(tx, { action: 'idea_group.updated', entityType: 'idea_group', entityId: id, summary: `Updated idea group "${updated.name}"`, changes: changes as Prisma.InputJsonObject });
      }
      return this.groupDto(auth, updated, await tx.idea.count({ where: { tenantId, groupId: id } }));
    });
  }

  /** Deletes a group; its ideas are kept and become ungrouped. */
  removeGroup(id: string): Promise<void> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const group = assertFound(await tx.ideaGroup.findFirst({ where: { id, tenantId } }), 'Idea group');
      this.assertCanEditGroup(auth, group);
      const moved = await tx.idea.updateMany({ where: { tenantId, groupId: id }, data: { groupId: null } });
      await tx.ideaGroup.delete({ where: { id } });
      await this.audit.record(tx, {
        action: 'idea_group.deleted',
        entityType: 'idea_group',
        entityId: id,
        summary: `Deleted idea group "${group.name}"${moved.count ? ` (${moved.count} ideas kept without a group)` : ''}`,
      });
    });
  }

  // ─────────────────────────── Ideas ───────────────────────────

  list(q: IdeaListQuery): Promise<Paginated<IdeaSummaryDto>> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const where: Prisma.IdeaWhereInput = {
        tenantId,
        ...(q.groupId === 'none' ? { groupId: null } : q.groupId ? { groupId: q.groupId } : {}),
        ...(q.q && {
          OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { body: { contains: q.q, mode: 'insensitive' } }],
        }),
      };
      const rows = await tx.idea.findMany({
        where,
        omit: { body: true },
        include: ideaInclude,
        orderBy: [orderBy(q.sort, ['lastActivityAt', 'createdAt', 'title'] as const, { lastActivityAt: 'desc' }), { id: 'desc' }],
        ...pageArgs(q),
      });
      const total = await tx.idea.count({ where });
      const counts = await this.commentCounts(tx, tenantId, rows.map((r) => r.id));
      return paginated(
        rows.map((r) => this.summaryDto(r, counts)),
        total,
        q,
      );
    });
  }

  get(id: string): Promise<IdeaDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => this.ideaDto(tx, auth, await this.findIdea(tx, auth, id)));
  }

  create(input: CreateIdeaInput): Promise<IdeaDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const group = input.groupId ? await this.groupForIdea(tx, tenantId, input.groupId) : null;
      const now = new Date();
      const idea = await tx.idea.create({
        data: {
          tenantId,
          title: input.title,
          body: input.body,
          excerpt: markdownExcerpt(input.body),
          groupId: group?.id ?? null,
          authorId: auth.membershipId,
          updatedById: auth.membershipId,
          lastActivityAt: now,
          createdAt: now,
          updatedAt: now,
        },
        include: ideaDetailInclude,
      });
      await this.linkImages(tx, tenantId, idea.id, input.body);
      await this.audit.record(tx, { action: 'idea.created', entityType: 'idea', entityId: idea.id, summary: `Shared the idea "${idea.title}"` });
      await this.events.publish(tx, 'idea.created', {
        ideaId: idea.id,
        title: idea.title,
        group: group?.name ?? null,
        description: idea.excerpt || null,
        authorMembershipId: auth.membershipId,
        actorMembershipId: auth.membershipId,
      });
      return this.ideaDto(tx, auth, idea);
    });
  }

  update(id: string, input: UpdateIdeaInput): Promise<IdeaDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const idea = await this.findIdea(tx, auth, id);
      if (!this.canEditIdea(auth, idea)) throw forbidden('Only the author or an idea manager can edit this idea', 'IDEA_EDIT_FORBIDDEN');
      const group = input.groupId ? await this.groupForIdea(tx, tenantId, input.groupId) : input.groupId === null ? null : undefined;
      const data: Prisma.IdeaUncheckedUpdateManyInput = {};
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      if (input.title !== undefined && input.title !== idea.title) {
        data.title = input.title;
        changes.title = { from: idea.title, to: input.title };
      }
      if (input.body !== undefined && input.body !== idea.body) {
        data.body = input.body;
        data.excerpt = markdownExcerpt(input.body);
        changes.body = { from: `${idea.body.length} characters`, to: `${input.body.length} characters` };
      }
      if (group !== undefined && (group?.id ?? null) !== idea.groupId) {
        data.groupId = group?.id ?? null;
        changes.group = { from: idea.group?.name ?? null, to: group?.name ?? null };
      }
      if (!Object.keys(data).length) return this.ideaDto(tx, auth, idea);

      const now = new Date();
      const saved = await tx.idea.updateMany({
        // Optimistic concurrency: only save over the version the editor started from.
        where: { id, tenantId, ...(input.baseUpdatedAt && { updatedAt: new Date(input.baseUpdatedAt) }) },
        data: { ...data, updatedAt: now, updatedById: auth.membershipId, lastActivityAt: now },
      });
      if (saved.count === 0) {
        throw conflict('Someone else saved this idea while you were editing. Reload it to see their changes.', 'IDEA_CHANGED');
      }
      if (input.body !== undefined) await this.linkImages(tx, tenantId, id, input.body);
      await this.audit.record(tx, {
        action: 'idea.updated',
        entityType: 'idea',
        entityId: id,
        summary: `Edited the idea "${input.title ?? idea.title}"`,
        changes: changes as Prisma.InputJsonObject,
      });
      return this.ideaDto(tx, auth, await this.findIdea(tx, auth, id));
    });
  }

  /** Deletes an idea with its comments and images. */
  remove(id: string): Promise<void> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const idea = await this.findIdea(tx, auth, id);
      if (!this.canEditIdea(auth, idea)) throw forbidden('Only the author or an idea manager can delete this idea', 'IDEA_EDIT_FORBIDDEN');
      await tx.idea.delete({ where: { id: idea.id } });
      await this.audit.record(tx, { action: 'idea.deleted', entityType: 'idea', entityId: idea.id, summary: `Deleted the idea "${idea.title}"` });
    });
  }

  // ─────────────────────────── Comments ───────────────────────────

  comments(ideaId: string): Promise<IdeaCommentDto[]> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      if (!(await tx.idea.findFirst({ where: { id: ideaId, tenantId }, select: { id: true } }))) throw notFound('Idea');
      const rows = await tx.ideaComment.findMany({
        where: { tenantId, ideaId },
        include: commentInclude,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 2000,
      });
      return rows.map((c) => this.commentDto(auth, c));
    });
  }

  /**
   * Adds a discussion comment, starts a thread on a passage (`anchor`) or replies to a thread
   * (`parentId`; replies always attach to the thread's first comment and reopen a resolved thread).
   */
  addComment(ideaId: string, input: CreateIdeaCommentInput): Promise<IdeaCommentDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const idea = await tx.idea.findFirst({
        where: { id: ideaId, tenantId },
        select: { id: true, title: true, authorId: true, group: { select: { name: true } } },
      });
      if (!idea) throw notFound('Idea');
      let thread: { id: string; anchorQuote: string | null; resolvedAt: Date | null } | null = null;
      if (input.parentId) {
        const threadSelect = { id: true, parentId: true, anchorQuote: true, resolvedAt: true } as const;
        const parent = await tx.ideaComment.findFirst({ where: { id: input.parentId, tenantId, ideaId }, select: threadSelect });
        const root = parent?.parentId ? await tx.ideaComment.findFirst({ where: { id: parent.parentId, tenantId, ideaId }, select: threadSelect }) : parent;
        if (!root) throw new BadRequestException({ message: 'The comment you are replying to was not found', code: 'INVALID_PARENT' });
        thread = root;
      }
      const now = new Date();
      const comment = await tx.ideaComment.create({
        data: {
          tenantId,
          ideaId,
          parentId: thread?.id ?? null,
          authorId: auth.membershipId,
          body: input.body,
          ...(input.anchor && {
            anchorQuote: input.anchor.quote,
            anchorPrefix: input.anchor.prefix,
            anchorSuffix: input.anchor.suffix,
            anchorStart: input.anchor.start ?? null,
          }),
          createdAt: now,
        },
        include: commentInclude,
      });
      if (thread?.resolvedAt) await tx.ideaComment.update({ where: { id: thread.id }, data: { resolvedAt: null, resolvedById: null } });
      await tx.idea.update({ where: { id: ideaId }, data: { lastActivityAt: now } });
      await this.linkImages(tx, tenantId, ideaId, input.body);
      const quote = input.anchor?.quote ?? thread?.anchorQuote ?? null;
      await this.events.publish(tx, 'idea.commented', {
        ideaId,
        commentId: comment.id,
        threadId: thread?.id ?? (input.anchor ? comment.id : null),
        kind: input.anchor ? 'text' : thread ? 'reply' : 'comment',
        title: idea.title,
        group: idea.group?.name ?? null,
        quote: quote ? markdownExcerpt(quote, 200) : null,
        comment: markdownExcerpt(input.body, 280),
        authorMembershipId: idea.authorId,
        actorMembershipId: auth.membershipId,
      });
      return this.commentDto(auth, comment);
    });
  }

  /** Only the author edits their own words. */
  updateComment(id: string, body: string): Promise<IdeaCommentDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      const comment = assertFound(await tx.ideaComment.findFirst({ where: { id, tenantId } }), 'Comment');
      if (!auth.membershipId || comment.authorId !== auth.membershipId) throw forbidden('You can only edit your own comments', 'COMMENT_EDIT_FORBIDDEN');
      const updated = await tx.ideaComment.update({ where: { id }, data: { body, editedAt: new Date() }, include: commentInclude });
      await this.linkImages(tx, tenantId, comment.ideaId, body);
      return this.commentDto(auth, updated);
    });
  }

  /** The author or an idea manager; deleting a thread's first comment deletes its replies. */
  removeComment(id: string): Promise<void> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const comment = assertFound(
        await tx.ideaComment.findFirst({ where: { id, tenantId: auth.tenantId! }, include: { idea: { select: { title: true } } } }),
        'Comment',
      );
      const mine = !!auth.membershipId && comment.authorId === auth.membershipId;
      if (!mine && !auth.permissions.has('ideas.manage')) throw forbidden('You can only delete your own comments', 'COMMENT_DELETE_FORBIDDEN');
      await tx.ideaComment.delete({ where: { id } });
      if (!mine) {
        await this.audit.record(tx, {
          action: 'idea.comment_deleted',
          entityType: 'idea',
          entityId: comment.ideaId,
          summary: `Deleted a comment on the idea "${comment.idea.title}"`,
        });
      }
    });
  }

  /** Resolves or reopens a thread about a passage of the idea. */
  setThreadResolved(id: string, resolved: boolean): Promise<IdeaCommentDto> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const comment = assertFound(await tx.ideaComment.findFirst({ where: { id, tenantId: auth.tenantId! } }), 'Comment');
      if (comment.parentId || !comment.anchorQuote) {
        throw new BadRequestException({ message: 'Only comments on the text can be resolved', code: 'NOT_A_THREAD' });
      }
      const updated = await tx.ideaComment.update({
        where: { id },
        data: resolved ? { resolvedAt: comment.resolvedAt ?? new Date(), resolvedById: comment.resolvedById ?? auth.membershipId } : { resolvedAt: null, resolvedById: null },
        include: commentInclude,
      });
      return this.commentDto(auth, updated);
    });
  }

  // ─────────────────────────── Images ───────────────────────────

  uploadImage(file: UploadedImage | undefined): Promise<IdeaImageDto> {
    const auth = requireAuth();
    if (!file?.buffer?.length) throw new BadRequestException({ message: 'Choose an image to upload', code: 'IMAGE_REQUIRED' });
    const type = sniffImageType(file.buffer);
    if (!type) throw new BadRequestException({ message: 'Only PNG, JPEG, WebP and GIF images can be added', code: 'UNSUPPORTED_IMAGE' });
    return this.db.tenant(async (tx) => {
      const tenantId = auth.tenantId!;
      await tx.ideaImage.deleteMany({ where: { tenantId, ideaId: null, createdAt: { lt: new Date(Date.now() - ORPHAN_IMAGE_TTL_MS) } } });
      const used = await tx.ideaImage.aggregate({ where: { tenantId }, _sum: { size: true } });
      if ((used._sum.size ?? 0) + file.buffer.length > IDEA_IMAGE_TENANT_QUOTA_BYTES) {
        throw new PayloadTooLargeException({
          message: 'Image storage for ideas is full (200 MB). Delete ideas you no longer need, or use smaller images.',
          code: 'IMAGE_QUOTA_EXCEEDED',
        });
      }
      const image = await tx.ideaImage.create({
        data: { tenantId, uploadedById: auth.membershipId, contentType: type, size: file.buffer.length, data: new Uint8Array(file.buffer) },
        select: { id: true, size: true },
      });
      return { id: image.id, url: ideaImageUrl(image.id), contentType: type, size: image.size };
    });
  }

  image(id: string): Promise<{ data: Buffer; contentType: IdeaImageType; size: number }> {
    const auth = requireAuth();
    return this.db.tenant(async (tx) => {
      const image = assertFound(
        await tx.ideaImage.findFirst({ where: { id, tenantId: auth.tenantId! }, select: { data: true, contentType: true, size: true } }),
        'Image',
      );
      return { data: Buffer.from(image.data), contentType: image.contentType as IdeaImageType, size: image.size };
    });
  }

  // ─────────────────────────── Helpers ───────────────────────────

  private findIdea(tx: Tx, auth: AuthContext, id: string): Promise<IdeaDetailRow> {
    return tx.idea
      .findFirst({ where: { id, tenantId: auth.tenantId! }, include: ideaDetailInclude })
      .then((idea) => assertFound(idea, 'Idea'));
  }

  private async groupForIdea(tx: Tx, tenantId: string, groupId: string) {
    const group = await tx.ideaGroup.findFirst({ where: { id: groupId, tenantId }, select: { id: true, name: true } });
    if (!group) throw new BadRequestException({ message: 'That group no longer exists', code: 'INVALID_GROUP' });
    return group;
  }

  private async assertGroupNameFree(tx: Tx, tenantId: string, name: string, exceptId?: string) {
    const clash = await tx.ideaGroup.findFirst({
      where: { tenantId, name: { equals: name, mode: 'insensitive' }, ...(exceptId && { id: { not: exceptId } }) },
      select: { id: true },
    });
    if (clash) throw conflict(`There is already a group called "${name}"`, 'IDEA_GROUP_EXISTS');
  }

  private canEditGroup(auth: AuthContext, group: { createdById: string | null }) {
    return auth.permissions.has('ideas.manage') || (auth.permissions.has('ideas.contribute') && !!auth.membershipId && group.createdById === auth.membershipId);
  }

  private assertCanEditGroup(auth: AuthContext, group: { createdById: string | null }) {
    if (!this.canEditGroup(auth, group)) throw forbidden('Only the person who created this group or an idea manager can change it', 'IDEA_GROUP_FORBIDDEN');
  }

  private canEditIdea(auth: AuthContext, idea: { authorId: string | null }) {
    return auth.permissions.has('ideas.manage') || (auth.permissions.has('ideas.contribute') && !!auth.membershipId && idea.authorId === auth.membershipId);
  }

  /** Attaches newly uploaded images referenced by the text to the idea (they are deleted with it). */
  private async linkImages(tx: Tx, tenantId: string, ideaId: string, markdown: string) {
    const ids = ideaImageIds(markdown);
    if (ids.length) await tx.ideaImage.updateMany({ where: { tenantId, id: { in: ids }, ideaId: null }, data: { ideaId } });
  }

  private async commentCounts(tx: Tx, tenantId: string, ideaIds: string[]): Promise<CommentCounts> {
    if (!ideaIds.length) return { all: new Map(), open: new Map() };
    const all = await tx.ideaComment.groupBy({ by: ['ideaId'], where: { tenantId, ideaId: { in: ideaIds } }, _count: { _all: true } });
    const open = await tx.ideaComment.groupBy({
      by: ['ideaId'],
      where: { tenantId, ideaId: { in: ideaIds }, parentId: null, anchorQuote: { not: null }, resolvedAt: null },
      _count: { _all: true },
    });
    return { all: new Map(all.map((r) => [r.ideaId, r._count._all])), open: new Map(open.map((r) => [r.ideaId, r._count._all])) };
  }

  private groupDto(auth: AuthContext, g: GroupRow, ideaCount: number): IdeaGroupDto {
    return {
      id: g.id,
      name: g.name,
      color: g.color,
      description: g.description,
      ideaCount,
      createdBy: toMemberRef(g.createdBy),
      createdAt: g.createdAt.toISOString(),
      updatedAt: g.updatedAt.toISOString(),
      canEdit: this.canEditGroup(auth, g),
    };
  }

  private summaryDto(r: Omit<IdeaRow, 'body'>, counts: CommentCounts): IdeaSummaryDto {
    return {
      id: r.id,
      title: r.title,
      excerpt: r.excerpt,
      group: r.group ? { id: r.group.id, name: r.group.name, color: r.group.color } : null,
      author: toMemberRef(r.author),
      commentCount: counts.all.get(r.id) ?? 0,
      openThreadCount: counts.open.get(r.id) ?? 0,
      lastActivityAt: r.lastActivityAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    };
  }

  private async ideaDto(tx: Tx, auth: AuthContext, idea: IdeaDetailRow): Promise<IdeaDto> {
    const counts = await this.commentCounts(tx, idea.tenantId, [idea.id]);
    const canEdit = this.canEditIdea(auth, idea);
    return { ...this.summaryDto(idea, counts), body: idea.body, updatedBy: toMemberRef(idea.updatedBy), canEdit, canDelete: canEdit };
  }

  private commentDto(auth: AuthContext, c: CommentRow): IdeaCommentDto {
    const mine = !!auth.membershipId && c.authorId === auth.membershipId;
    return {
      id: c.id,
      ideaId: c.ideaId,
      parentId: c.parentId,
      body: c.body,
      author: toMemberRef(c.author),
      anchor: c.anchorQuote ? { quote: c.anchorQuote, prefix: c.anchorPrefix ?? '', suffix: c.anchorSuffix ?? '', start: c.anchorStart } : null,
      resolvedAt: c.resolvedAt?.toISOString() ?? null,
      resolvedBy: toMemberRef(c.resolvedBy),
      editedAt: c.editedAt?.toISOString() ?? null,
      createdAt: c.createdAt.toISOString(),
      isMine: mine,
      canDelete: mine || auth.permissions.has('ideas.manage'),
    };
  }
}
