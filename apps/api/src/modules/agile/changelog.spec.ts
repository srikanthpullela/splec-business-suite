import { generateChangelog, type ChangelogTask } from './changelog';

const t = (
  key: string,
  type: ChangelogTask['type'],
  title = `${key} title`,
  status: ChangelogTask['status'] = 'DONE',
): ChangelogTask => ({ key, title, type, status });

describe('generateChangelog', () => {
  it('groups done tasks into features, improvements, bug fixes and support (in that order)', () => {
    const md = generateChangelog([
      t('WEB-4', 'BUG', 'Fix crash on login'),
      t('WEB-1', 'STORY', 'Checkout flow'),
      t('WEB-7', 'SUPPORT', 'Export data for ACME'),
      t('WEB-3', 'TASK', 'Upgrade build tooling'),
      t('WEB-2', 'FEATURE', 'Dark mode'),
      t('WEB-5', 'IMPROVEMENT', 'Faster search'),
      t('WEB-6', 'EPIC', 'Payments'),
    ]);
    expect(md).toBe(
      [
        '## ✨ Features',
        '- WEB-1: Checkout flow',
        '- WEB-2: Dark mode',
        '- WEB-6: Payments',
        '',
        '## 🛠 Improvements',
        '- WEB-3: Upgrade build tooling',
        '- WEB-5: Faster search',
        '',
        '## 🐞 Bug fixes',
        '- WEB-4: Fix crash on login',
        '',
        '## 🙋 Support',
        '- WEB-7: Export data for ACME',
      ].join('\n'),
    );
  });

  it('only includes DONE tasks, orders keys numerically and omits empty sections', () => {
    const md = generateChangelog([
      t('APP-10', 'BUG'),
      t('APP-9', 'BUG'),
      t('APP-2', 'BUG'),
      t('APP-3', 'FEATURE', 'Not shipped', 'IN_PROGRESS'),
    ]);
    expect(md).toBe(
      ['## 🐞 Bug fixes', '- APP-2: APP-2 title', '- APP-9: APP-9 title', '- APP-10: APP-10 title'].join(
        '\n',
      ),
    );
    expect(md).not.toContain('Features');
  });

  it('keeps every item on one line and returns an empty string when nothing is done', () => {
    expect(generateChangelog([t('X-1', 'TASK', '  Multi\nline\t title  ')])).toBe(
      '## 🛠 Improvements\n- X-1: Multi line title',
    );
    expect(generateChangelog([])).toBe('');
    expect(generateChangelog([t('X-2', 'BUG', 'Open', 'TODO')])).toBe('');
  });
});
