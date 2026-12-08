import type { TaskPriority, TaskStatus, TaskType } from '@splec/shared';

// Pure mapping from Jira Cloud (REST v3) issues to Elqyra tasks.

export interface JiraIssue {
  id: string;
  key: string;
  fields?: {
    summary?: string | null;
    description?: unknown;
    issuetype?: { name?: string | null; subtask?: boolean | null } | null;
    status?: { name?: string | null; statusCategory?: { key?: string | null } | null } | null;
    priority?: { name?: string | null } | null;
    assignee?: { emailAddress?: string | null; displayName?: string | null } | null;
    duedate?: string | null;
    created?: string | null;
    updated?: string | null;
    resolutiondate?: string | null;
    labels?: unknown;
    parent?: { id?: string | null; key?: string | null; fields?: { issuetype?: { name?: string | null } | null } | null } | null;
  } | null;
}

export type StatusCategory = 'new' | 'indeterminate' | 'done';

/** Jira status category → Elqyra status: new → TODO, indeterminate → IN_PROGRESS, done → DONE. */
export function mapJiraStatusCategory(categoryKey: string | null | undefined): TaskStatus {
  switch ((categoryKey ?? '').toLowerCase()) {
    case 'done':
      return 'DONE';
    case 'indeterminate':
      return 'IN_PROGRESS';
    default:
      return 'TODO';
  }
}

/** The Jira-equivalent category of an Elqyra status (finer Elqyra states such as CODE_REVIEW count as "in progress"). */
export function statusCategoryOf(status: TaskStatus): StatusCategory {
  if (status === 'DONE') return 'done';
  if (status === 'TODO' || status === 'BACKLOG') return 'new';
  return 'indeterminate';
}

/** Bug → BUG, Story → STORY, Epic → EPIC, everything else (Task, Sub-task, custom types) → TASK. */
export function mapJiraIssueType(name: string | null | undefined): TaskType {
  switch ((name ?? '').trim().toLowerCase()) {
    case 'bug':
      return 'BUG';
    case 'story':
      return 'STORY';
    case 'epic':
      return 'EPIC';
    default:
      return 'TASK';
  }
}

/** Highest/High/Medium/Low/Lowest (and the legacy Blocker/Critical/Major/Minor/Trivial scheme); null when unknown. */
export function mapJiraPriority(name: string | null | undefined): TaskPriority | null {
  switch ((name ?? '').trim().toLowerCase()) {
    case 'highest':
    case 'blocker':
    case 'critical':
      return 'HIGHEST';
    case 'high':
    case 'major':
      return 'HIGH';
    case 'medium':
      return 'MEDIUM';
    case 'low':
    case 'minor':
      return 'LOW';
    case 'lowest':
    case 'trivial':
      return 'LOWEST';
    default:
      return null;
  }
}

type AdfNode = { type?: unknown; text?: unknown; content?: unknown; attrs?: Record<string, unknown> | null };

const INLINE_CONTAINERS = new Set(['paragraph', 'heading', 'codeBlock']);
const TIGHT_CONTAINERS = new Set(['listItem', 'tableCell', 'tableHeader', 'taskItem', 'decisionItem']);

const str = (v: unknown): string | null => (typeof v === 'string' && v.length ? v : null);
const children = (n: AdfNode): AdfNode[] => (Array.isArray(n.content) ? (n.content.filter((c) => c && typeof c === 'object') as AdfNode[]) : []);

function renderAdf(node: AdfNode, depth: number): string {
  const kids = children(node);
  const indent = '  '.repeat(depth);
  switch (node.type) {
    case 'text':
      return typeof node.text === 'string' ? node.text : '';
    case 'hardBreak':
      return '\n';
    case 'mention':
      return str(node.attrs?.text) ?? '@someone';
    case 'emoji':
      return str(node.attrs?.text) ?? str(node.attrs?.shortName) ?? '';
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard':
      return str(node.attrs?.url) ?? '';
    case 'status':
      return str(node.attrs?.text) ? `[${node.attrs!.text as string}]` : '';
    case 'date': {
      const ts = Number(node.attrs?.timestamp);
      return Number.isFinite(ts) && ts > 0 ? new Date(ts).toISOString().slice(0, 10) : '';
    }
    case 'rule':
      return '---';
    case 'media':
    case 'mediaSingle':
    case 'mediaGroup':
    case 'mediaInline':
      return '';
    case 'bulletList':
      return kids.map((c) => `${indent}- ${renderAdf(c, depth + 1).trimStart()}`).join('\n');
    case 'orderedList': {
      const start = Number(node.attrs?.order) || 1;
      return kids.map((c, i) => `${indent}${start + i}. ${renderAdf(c, depth + 1).trimStart()}`).join('\n');
    }
    case 'taskList':
      return kids.map((c) => `${indent}- [${c.attrs?.state === 'DONE' ? 'x' : ' '}] ${renderAdf(c, depth + 1).trimStart()}`).join('\n');
    case 'tableRow':
      return kids.map((c) => renderAdf(c, depth).replace(/\s*\n\s*/g, ' ').trim()).join(' | ');
    default: {
      if (typeof node.type === 'string' && INLINE_CONTAINERS.has(node.type)) return kids.map((c) => renderAdf(c, depth)).join('');
      const separator = typeof node.type === 'string' && (TIGHT_CONTAINERS.has(node.type) || node.type === 'table') ? '\n' : '\n\n';
      return kids
        .map((c) => renderAdf(c, depth))
        .filter((s) => s.trim().length > 0)
        .join(separator);
    }
  }
}

/** Atlassian Document Format → plain text (walks text nodes; lists, tables and breaks kept readable). */
export function adfToText(doc: unknown, maxLength = 50_000): string {
  if (typeof doc === 'string') return doc.trim().slice(0, maxLength);
  if (!doc || typeof doc !== 'object') return '';
  return renderAdf(doc as AdfNode, 0)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLength);
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function sanitizeLabels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const l of raw) {
    if (typeof l !== 'string') continue;
    const v = l.trim().slice(0, 40);
    if (v) out.add(v);
    if (out.size >= 20) break;
  }
  return [...out];
}

function validDate(v: string | null | undefined): Date | null {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

export interface MappedJiraIssue {
  id: string;
  key: string;
  title: string;
  description: string | null;
  type: TaskType;
  status: TaskStatus;
  statusCategory: StatusCategory;
  statusName: string | null;
  issueTypeName: string | null;
  /** null = Jira sent no priority (keep the current value / default MEDIUM). */
  priority: TaskPriority | null;
  /** undefined = field not returned (leave unchanged); null = cleared in Jira. */
  dueDate: string | null | undefined;
  labels: string[];
  assigneeEmail: string | null;
  parent: { id: string; key: string | null; isEpic: boolean } | null;
  createdAt: Date | null;
  updatedAt: Date | null;
  resolvedAt: Date | null;
}

export function mapJiraIssue(issue: JiraIssue): MappedJiraIssue {
  const f = issue.fields ?? {};
  const categoryKey = f.status?.statusCategory?.key ?? null;
  const status = mapJiraStatusCategory(categoryKey);
  const summary = typeof f.summary === 'string' ? f.summary.replace(/\s+/g, ' ').trim() : '';
  const due = f.duedate === undefined ? undefined : typeof f.duedate === 'string' && DATE_ONLY.test(f.duedate) ? f.duedate : null;
  const email = f.assignee?.emailAddress?.trim().toLowerCase();
  const parentId = f.parent?.id ? String(f.parent.id) : null;
  return {
    id: String(issue.id),
    key: issue.key,
    title: (summary || issue.key).slice(0, 300),
    description: adfToText(f.description) || null,
    type: mapJiraIssueType(f.issuetype?.name),
    status,
    statusCategory: statusCategoryOf(status),
    statusName: f.status?.name ?? null,
    issueTypeName: f.issuetype?.name ?? null,
    priority: mapJiraPriority(f.priority?.name),
    dueDate: due,
    labels: sanitizeLabels(f.labels),
    assigneeEmail: email || null,
    parent: parentId ? { id: parentId, key: f.parent?.key ?? null, isEpic: mapJiraIssueType(f.parent?.fields?.issuetype?.name) === 'EPIC' } : null,
    createdAt: validDate(f.created),
    updatedAt: validDate(f.updated),
    resolvedAt: validDate(f.resolutiondate),
  };
}

/**
 * Formats a timestamp for JQL (`"yyyy/MM/dd HH:mm"`). JQL dates are interpreted in the Jira user's
 * time zone, so pass the `timeZone` reported by `/myself`.
 */
export function formatJqlDateTime(date: Date, timeZone?: string | null): string {
  const format = (tz: string) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = format(timeZone || 'UTC');
  } catch {
    parts = format('UTC');
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return `${get('year')}/${get('month')}/${get('day')} ${get('hour')}:${get('minute')}`;
}
