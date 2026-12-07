import { extractTaskKeys, mergeTaskKeys } from './task-keys';

describe('extractTaskKeys', () => {
  const keys = (text: string | null | undefined, opts?: Parameters<typeof extractTaskKeys>[1]) => extractTaskKeys(text, opts).map((k) => k.key);

  it('finds keys anywhere in a commit message', () => {
    expect(keys('WEB-12: fix login\n\nAlso touches API2-7 and WEB-12 again')).toEqual(['WEB-12', 'API2-7']);
    expect(extractTaskKeys('Fixes MOB-3')).toEqual([{ code: 'MOB', number: 3, key: 'MOB-3' }]);
  });

  it('respects word boundaries and the project-code shape', () => {
    expect(keys('xWEB-12 WEB-12a WEB_12 W-1 1AB-2 ABCDEFGHIJK-1')).toEqual([]);
    expect(keys('(WEB-12) [WEB-13], WEB-14. feature/WEB-15-login')).toEqual(['WEB-12', 'WEB-13', 'WEB-14', 'WEB-15']);
    expect(keys('ABCDEFGHIJ-1')).toEqual(['ABCDEFGHIJ-1']);
  });

  it('is case-sensitive unless asked (branch names are usually lowercase)', () => {
    expect(keys('encoding is utf-8 and web-12')).toEqual([]);
    expect(keys('feature/web-12-login', { caseInsensitive: true })).toEqual(['WEB-12']);
  });

  it('normalises numbers, skips zero and caps the result', () => {
    expect(keys('WEB-007 WEB-7 WEB-0')).toEqual(['WEB-7']);
    expect(keys(Array.from({ length: 80 }, (_, i) => `WEB-${i + 1}`).join(' '), { max: 10 })).toHaveLength(10);
    expect(keys('')).toEqual([]);
    expect(keys(null)).toEqual([]);
  });

  it('merges lists without duplicates', () => {
    expect(mergeTaskKeys(extractTaskKeys('WEB-1 WEB-2'), extractTaskKeys('WEB-2 API-1')).map((k) => k.key)).toEqual(['WEB-1', 'WEB-2', 'API-1']);
  });
});
