import { latestDigestDue } from './director-email.service';

describe('weekly director schedule', () => {
  it.each([
    ['2026-12-14T03:29:59.000Z', '2026-12-07T03:30:00.000Z'],
    ['2026-12-14T03:30:00.000Z', '2026-12-14T03:30:00.000Z'],
    ['2026-12-20T23:59:00.000Z', '2026-12-14T03:30:00.000Z'],
  ])('finds the latest Monday 9am India time at %s', (now, expected) => {
    expect(latestDigestDue(new Date(now)).toISOString()).toBe(expected);
  });
});
