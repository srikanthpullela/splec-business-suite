import { normalizeJiraSiteUrl } from '@splec/shared';
import { adfToText, formatJqlDateTime, mapJiraIssue, mapJiraIssueType, mapJiraPriority, mapJiraStatusCategory, statusCategoryOf } from './jira-mapping';

describe('Jira mapping', () => {
  it('maps status categories', () => {
    expect(mapJiraStatusCategory('new')).toBe('TODO');
    expect(mapJiraStatusCategory('indeterminate')).toBe('IN_PROGRESS');
    expect(mapJiraStatusCategory('done')).toBe('DONE');
    expect(mapJiraStatusCategory('undefined')).toBe('TODO');
    expect(mapJiraStatusCategory(null)).toBe('TODO');
    expect(statusCategoryOf('CODE_REVIEW')).toBe('indeterminate');
    expect(statusCategoryOf('BACKLOG')).toBe('new');
    expect(statusCategoryOf('DONE')).toBe('done');
  });

  it('maps issue types (unknown → TASK)', () => {
    expect(mapJiraIssueType('Bug')).toBe('BUG');
    expect(mapJiraIssueType('story')).toBe('STORY');
    expect(mapJiraIssueType('Epic')).toBe('EPIC');
    expect(mapJiraIssueType('Task')).toBe('TASK');
    expect(mapJiraIssueType('Sub-task')).toBe('TASK');
    expect(mapJiraIssueType('Spike')).toBe('TASK');
    expect(mapJiraIssueType(undefined)).toBe('TASK');
  });

  it('maps priorities (standard and legacy schemes)', () => {
    expect(['Highest', 'High', 'Medium', 'Low', 'Lowest'].map(mapJiraPriority)).toEqual(['HIGHEST', 'HIGH', 'MEDIUM', 'LOW', 'LOWEST']);
    expect(['Blocker', 'Major', 'Minor', 'Trivial'].map(mapJiraPriority)).toEqual(['HIGHEST', 'HIGH', 'LOW', 'LOWEST']);
    expect(mapJiraPriority('P0 – custom')).toBeNull();
    expect(mapJiraPriority(null)).toBeNull();
  });

  it('converts Atlassian Document Format to plain text', () => {
    const doc = {
      type: 'doc',
      version: 1,
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Steps' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Hello ' }, { type: 'text', text: 'world', marks: [{ type: 'strong' }] }, { type: 'hardBreak' }, { type: 'text', text: 'next line' }] },
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] },
            {
              type: 'listItem',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'two' }] },
                { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'nested' }] }] }] },
              ],
            },
          ],
        },
        { type: 'orderedList', attrs: { order: 3 }, content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'third' }] }] }] },
        { type: 'paragraph', content: [{ type: 'mention', attrs: { id: 'x', text: '@Asha' } }, { type: 'text', text: ' see ' }, { type: 'inlineCard', attrs: { url: 'https://example.com' } }, { type: 'emoji', attrs: { shortName: ':smile:', text: '😄' } }] },
        { type: 'codeBlock', attrs: { language: 'js' }, content: [{ type: 'text', text: 'const a = 1;\nconst b = 2;' }] },
        { type: 'mediaSingle', content: [{ type: 'media', attrs: { id: 'abc', type: 'file' } }] },
        { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A' }] }] }, { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'B' }] }] }] }] },
        { type: 'rule' },
      ],
    };
    expect(adfToText(doc)).toBe(
      ['Steps', 'Hello world\nnext line', '- one\n- two\n  - nested', '3. third', '@Asha see https://example.com😄', 'const a = 1;\nconst b = 2;', 'A | B', '---'].join('\n\n'),
    );
  });

  it('handles plain strings, empty and malformed documents, and truncates', () => {
    expect(adfToText('  plain v2 description ')).toBe('plain v2 description');
    expect(adfToText(null)).toBe('');
    expect(adfToText({ type: 'doc', content: 'nope' })).toBe('');
    expect(adfToText({ type: 'doc', content: [null, 5, { type: 'paragraph' }] })).toBe('');
    expect(adfToText({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x'.repeat(100) }] }] }, 10)).toBe('x'.repeat(10));
  });

  it('maps a full issue', () => {
    const m = mapJiraIssue({
      id: '10042',
      key: 'WEB-7',
      fields: {
        summary: '  Login   button broken ',
        description: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Repro' }] }] },
        issuetype: { name: 'Bug' },
        status: { name: 'In Review', statusCategory: { key: 'indeterminate' } },
        priority: { name: 'High' },
        assignee: { emailAddress: 'Dev@Example.com', displayName: 'Dev' },
        duedate: '2030-01-31',
        labels: ['frontend', '', 'x'.repeat(60), 42],
        parent: { id: '10001', key: 'WEB-1', fields: { issuetype: { name: 'Epic' } } },
        created: '2026-01-02T03:04:05.000+0000',
        resolutiondate: null,
      },
    });
    expect(m).toMatchObject({
      id: '10042',
      key: 'WEB-7',
      title: 'Login button broken',
      description: 'Repro',
      type: 'BUG',
      status: 'IN_PROGRESS',
      statusCategory: 'indeterminate',
      statusName: 'In Review',
      priority: 'HIGH',
      dueDate: '2030-01-31',
      labels: ['frontend', 'x'.repeat(40)],
      assigneeEmail: 'dev@example.com',
      parent: { id: '10001', key: 'WEB-1', isEpic: true },
      resolvedAt: null,
    });
    expect(m.createdAt?.toISOString()).toBe('2026-01-02T03:04:05.000Z');
  });

  it('distinguishes a missing due date field from a cleared one and falls back to the key for titles', () => {
    expect(mapJiraIssue({ id: '1', key: 'A-1', fields: {} })).toMatchObject({ title: 'A-1', dueDate: undefined, priority: null, type: 'TASK', status: 'TODO', parent: null });
    expect(mapJiraIssue({ id: '1', key: 'A-1', fields: { duedate: null } }).dueDate).toBeNull();
    expect(mapJiraIssue({ id: '1', key: 'A-1', fields: { duedate: 'soon' } }).dueDate).toBeNull();
  });

  it('formats JQL timestamps in the Jira user time zone', () => {
    const d = new Date('2026-12-07T08:05:00Z');
    expect(formatJqlDateTime(d, 'UTC')).toBe('2026/12/07 08:05');
    expect(formatJqlDateTime(d, 'Asia/Kolkata')).toBe('2026/12/07 13:35');
    expect(formatJqlDateTime(d, 'Not/AZone')).toBe('2026/12/07 08:05');
    expect(formatJqlDateTime(new Date('2026-12-07T23:59:00Z'), 'America/New_York')).toBe('2026/12/07 18:59');
  });

  it('only accepts https Jira Cloud sites (SSRF guard)', () => {
    expect(normalizeJiraSiteUrl('https://acme.atlassian.net')).toBe('https://acme.atlassian.net');
    expect(normalizeJiraSiteUrl('https://Acme-Dev.atlassian.net/jira/your-work?x=1')).toBe('https://acme-dev.atlassian.net');
    expect(normalizeJiraSiteUrl('acme.atlassian.net')).toBe('https://acme.atlassian.net');
    for (const bad of [
      'http://acme.atlassian.net',
      'https://atlassian.net',
      'https://acme.atlassian.net.evil.com',
      'https://evil.com/acme.atlassian.net',
      'https://user:pw@acme.atlassian.net',
      'https://acme.atlassian.net:8443',
      'https://169.254.169.254',
      'https://localhost',
      'ftp://acme.atlassian.net',
      'https://a.b.atlassian.net',
      '',
    ]) {
      expect(normalizeJiraSiteUrl(bad)).toBeNull();
    }
  });
});
