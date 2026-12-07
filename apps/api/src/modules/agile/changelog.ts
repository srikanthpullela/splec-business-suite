import { CHANGELOG_SECTIONS, type TaskStatus, type TaskType } from '@splec/shared';

export interface ChangelogTask {
  key: string;
  title: string;
  type: TaskType;
  status: TaskStatus;
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * Markdown release notes from the DONE tasks of a release, grouped by type (see `CHANGELOG_SECTIONS`):
 * `## ✨ Features` (features, stories, epics) · `## 🛠 Improvements` (improvements, tasks) · `## 🐞 Bug fixes` ·
 * `## 🙋 Support`. Each item is `- KEY: title`, ordered by key. Empty sections are omitted; returns '' when
 * nothing is done.
 */
export function generateChangelog(tasks: ChangelogTask[]): string {
  const done = tasks.filter((t) => t.status === 'DONE');
  const blocks: string[] = [];
  for (const section of CHANGELOG_SECTIONS) {
    const items = done
      .filter((t) => section.types.includes(t.type))
      .sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
    if (!items.length) continue;
    blocks.push(
      [`## ${section.emoji} ${section.title}`, ...items.map((t) => `- ${t.key}: ${oneLine(t.title)}`)].join(
        '\n',
      ),
    );
  }
  return blocks.join('\n\n');
}
