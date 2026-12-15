import { z } from 'zod';
import type { MemberRef } from '../types';
import { listQuerySchema, optionalText } from './common';

// Ideas: directors write ideas in markdown (grouped like folders), ask questions on any passage of
// the text (Word-style anchored threads) and discuss them below.

// ─────────────────────────── Limits ───────────────────────────

export const IDEA_TITLE_MAX = 200;
export const IDEA_BODY_MAX = 100_000;
export const IDEA_COMMENT_MAX = 20_000;
/** Longest passage a text comment can quote. */
export const IDEA_QUOTE_MAX = 1_000;
/** Characters of surrounding text stored with a quote to tell repeated passages apart. */
export const IDEA_QUOTE_CONTEXT = 64;
/** Largest image the API accepts (the web app shrinks photos before uploading). */
export const IDEA_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IDEA_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
export type IdeaImageType = (typeof IDEA_IMAGE_TYPES)[number];
/** Suggested group colours (any #rrggbb is accepted). */
export const IDEA_GROUP_COLORS = ['#2fa897', '#155260', '#3b82f6', '#e0a22e', '#f07a6a', '#a855f7', '#64748b'] as const;

// ─────────────────────────── Images in markdown ───────────────────────────

/** Uploaded images are referenced from markdown by this API path, e.g. `![Plan](/api/v1/idea-images/<id>)`. */
export const IDEA_IMAGE_PATH = '/api/v1/idea-images/';
export const ideaImageUrl = (id: string) => `${IDEA_IMAGE_PATH}${id}`;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const IMAGE_REF = new RegExp(`/api/v1/idea-images/(${UUID})`, 'gi');
const IMAGE_SRC = new RegExp(`^(?:https?://[^/]+)?/api/v1/idea-images/(${UUID})$`, 'i');

/** Ids of uploaded idea images referenced in a markdown text (deduplicated, lower-case). */
export function ideaImageIds(markdown: string): string[] {
  return [...new Set([...markdown.matchAll(IMAGE_REF)].map((m) => m[1]!.toLowerCase()))];
}

/** The image id when `src` points at an uploaded idea image (relative or absolute URL), else null. */
export function ideaImageIdFromSrc(src: string | null | undefined): string | null {
  const m = IMAGE_SRC.exec(src ?? '');
  return m ? m[1]!.toLowerCase() : null;
}

/** Plain-text preview of markdown: drops headings, images, code blocks, link targets and formatting marks. */
export function markdownExcerpt(markdown: string, max = 240): string {
  // Headings are structure, not content ("## Why now" would run into the first sentence).
  const text = plainText(markdown.replace(/^\s{0,3}#{1,6}\s.*$/gm, ' ')) || plainText(markdown);
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function plainText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/^\s*(?:[-*_]\s*){3,}$/gm, ' ')
    .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replace(/\*(\S(?:.*?\S)?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// ─────────────────────────── Groups ───────────────────────────

const hexColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #2fa897')
  .transform((c) => c.toLowerCase());

export const ideaGroupSchema = z.object({
  name: z.string().trim().min(1, 'Name the group').max(80),
  description: optionalText(500),
  color: hexColor.nullable().optional(),
});
export type IdeaGroupInput = z.infer<typeof ideaGroupSchema>;

export const updateIdeaGroupSchema = ideaGroupSchema.partial();
export type UpdateIdeaGroupInput = z.infer<typeof updateIdeaGroupSchema>;

// ─────────────────────────── Ideas ───────────────────────────

export const ideaListQuerySchema = listQuerySchema.extend({
  /** A group id, or `none` for ideas without a group. */
  groupId: z.union([z.uuid(), z.literal('none')]).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).default(24),
});
export type IdeaListQuery = z.infer<typeof ideaListQuerySchema>;

const ideaTitle = z.string().trim().min(1, 'Give the idea a title').max(IDEA_TITLE_MAX);
const ideaBody = z
  .string()
  .max(IDEA_BODY_MAX, 'Keep the idea under 100,000 characters')
  .transform((s) => s.replace(/\r\n?/g, '\n').trimEnd());

export const createIdeaSchema = z.object({
  title: ideaTitle,
  body: ideaBody.default(''),
  groupId: z.uuid().nullable().optional(),
});
export type CreateIdeaInput = z.infer<typeof createIdeaSchema>;

export const updateIdeaSchema = z.object({
  title: ideaTitle.optional(),
  body: ideaBody.optional(),
  groupId: z.uuid().nullable().optional(),
  /** The `updatedAt` the editor started from: if someone saved since, the API answers 409 IDEA_CHANGED. */
  baseUpdatedAt: z.iso.datetime({ offset: true }).optional(),
});
export type UpdateIdeaInput = z.infer<typeof updateIdeaSchema>;

// ─────────────────────────── Comments ───────────────────────────

/** The passage a text comment refers to, plus surrounding text to find it again after edits. */
export const ideaAnchorSchema = z.object({
  quote: z
    .string()
    .max(IDEA_QUOTE_MAX, 'Select a shorter passage (up to 1,000 characters)')
    .refine((s) => s.trim().length > 0, 'Select some text first'),
  prefix: z.string().max(IDEA_QUOTE_CONTEXT).default(''),
  suffix: z.string().max(IDEA_QUOTE_CONTEXT).default(''),
  /** Character offset of the quote in the rendered text when it was selected. */
  start: z.number().int().min(0).max(10_000_000).nullable().optional(),
});
export type IdeaAnchorInput = z.input<typeof ideaAnchorSchema>;

const commentBody = z.string().trim().min(1, 'Write something first').max(IDEA_COMMENT_MAX);

export const createIdeaCommentSchema = z
  .object({
    body: commentBody,
    /** Reply to a thread (the thread's first comment). */
    parentId: z.uuid().optional(),
    /** Starts a thread on a passage of the idea. */
    anchor: ideaAnchorSchema.optional(),
  })
  .refine((v) => !(v.parentId && v.anchor), { message: 'A reply cannot quote new text', path: ['anchor'] });
export type CreateIdeaCommentInput = z.infer<typeof createIdeaCommentSchema>;

export const updateIdeaCommentSchema = z.object({ body: commentBody });
export type UpdateIdeaCommentInput = z.infer<typeof updateIdeaCommentSchema>;

// ─────────────────────────── DTOs ───────────────────────────

export interface IdeaGroupRef {
  id: string;
  name: string;
  color: string | null;
}

export interface IdeaGroupDto extends IdeaGroupRef {
  description: string | null;
  ideaCount: number;
  createdBy: MemberRef | null;
  createdAt: string;
  updatedAt: string;
  /** The creator or someone with `ideas.manage` may rename or delete it. */
  canEdit: boolean;
}

export interface IdeaGroupsDto {
  groups: IdeaGroupDto[];
  totalIdeas: number;
  ungroupedIdeas: number;
}

export interface IdeaSummaryDto {
  id: string;
  title: string;
  excerpt: string;
  group: IdeaGroupRef | null;
  author: MemberRef | null;
  commentCount: number;
  /** Unresolved threads on passages of the text. */
  openThreadCount: number;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface IdeaDto extends IdeaSummaryDto {
  body: string;
  updatedBy: MemberRef | null;
  canEdit: boolean;
  canDelete: boolean;
}

export interface IdeaAnchorDto {
  quote: string;
  prefix: string;
  suffix: string;
  start: number | null;
}

export interface IdeaCommentDto {
  id: string;
  ideaId: string;
  /** The thread's first comment, for replies. */
  parentId: string | null;
  body: string;
  author: MemberRef | null;
  /** Set on the first comment of a thread about a passage. */
  anchor: IdeaAnchorDto | null;
  resolvedAt: string | null;
  resolvedBy: MemberRef | null;
  editedAt: string | null;
  createdAt: string;
  /** Written by the current user (may edit). */
  isMine: boolean;
  /** The author or someone with `ideas.manage`. */
  canDelete: boolean;
}

export interface IdeaImageDto {
  id: string;
  /** Use as the markdown image URL. */
  url: string;
  contentType: IdeaImageType;
  size: number;
}
