import {
  addDays,
  average,
  completionTime,
  computeBurndown,
  dayInZone,
  daysBetween,
  nextSprintName,
  type BurndownTask,
} from './agile-math';

const IST = 'Asia/Kolkata';
/** Instant for a wall-clock time in IST (UTC+05:30). */
const ist = (local: string) => new Date(`${local}+05:30`);

describe('agile date helpers', () => {
  it('buckets instants into calendar days in the company timezone', () => {
    const lateEvening = new Date('2026-12-07T20:00:00Z');
    expect(dayInZone(lateEvening, IST)).toBe('2026-12-08');
    expect(dayInZone(lateEvening, 'UTC')).toBe('2026-12-07');
    expect(dayInZone(lateEvening, 'America/New_York')).toBe('2026-12-07');
    expect(dayInZone(ist('2026-12-08T00:00:00'), IST)).toBe('2026-12-08');
    expect(dayInZone(ist('2026-12-07T23:59:59'), IST)).toBe('2026-12-07');
  });

  it('adds and diffs calendar days across month and year boundaries', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(daysBetween('2026-12-25', '2027-01-08')).toBe(14);
    expect(daysBetween('2026-03-08', '2026-03-09')).toBe(1);
    expect(daysBetween('2026-12-10', '2026-12-01')).toBe(-9);
  });

  it('names new sprints after the highest "Sprint N" or the sprint count', () => {
    expect(nextSprintName([])).toBe('Sprint 1');
    expect(nextSprintName(['Sprint 1', 'Sprint 2'])).toBe('Sprint 3');
    expect(nextSprintName(['Sprint 7'])).toBe('Sprint 8');
    expect(nextSprintName(['sprint 10', 'Sprint 2'])).toBe('Sprint 11');
    expect(nextSprintName(['Alpha', 'Beta'])).toBe('Sprint 3');
  });

  it('averages velocity to one decimal', () => {
    expect(average([])).toBeNull();
    expect(average([10, 20, 25])).toBe(18.3);
  });

  it('treats only DONE tasks as completed, falling back to updatedAt', () => {
    const updatedAt = new Date('2026-12-05T10:00:00Z');
    expect(completionTime({ status: 'IN_PROGRESS', completedAt: null, updatedAt })).toBeNull();
    expect(completionTime({ status: 'DONE', completedAt: null, updatedAt })).toBe(updatedAt);
    const completedAt = new Date('2026-12-04T10:00:00Z');
    expect(completionTime({ status: 'DONE', completedAt, updatedAt })).toBe(completedAt);
  });
});

describe('computeBurndown', () => {
  const tasks: BurndownTask[] = [
    { points: 5, completedAt: ist('2026-12-02T11:00:00') },
    { points: 3, completedAt: ist('2026-12-04T09:30:00') },
    { points: 8, completedAt: null },
    { points: 4, completedAt: null },
  ];
  const base = {
    startDate: '2026-12-01',
    endDate: '2026-12-10',
    committedPoints: 20,
    timeZone: IST,
    closedAt: null,
    tasks,
  };

  it('burns down remaining points by completion day and stops actuals at today', () => {
    const s = computeBurndown({ ...base, today: '2026-12-04' });
    expect(s).toMatchObject({ scopePoints: 20, completedPoints: 8, remainingPoints: 12 });
    expect(s.days).toHaveLength(10);
    expect(s.days.map((d) => d.date)).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
    ]);
    expect(s.days.slice(0, 4).map((d) => d.remainingPoints)).toEqual([20, 15, 15, 12]);
    expect(
      s.days
        .slice(4)
        .every((d) => d.remainingPoints === null && d.completedPoints === null && d.scopePoints === null),
    ).toBe(true);
  });

  it('draws the ideal line from the committed points to zero on the end date', () => {
    const s = computeBurndown({ ...base, today: '2026-12-04' });
    expect(s.days[0]!.idealPoints).toBe(20);
    expect(s.days[3]!.idealPoints).toBe(13.33);
    expect(s.days[9]!.idealPoints).toBe(0);
    const fallback = computeBurndown({
      ...base,
      committedPoints: null,
      tasks: tasks.slice(0, 2),
      today: '2026-12-04',
    });
    expect(fallback.days[0]!.idealPoints).toBe(8);
  });

  it('provides burnup values: completed never decreases and scope stays constant', () => {
    const s = computeBurndown({ ...base, today: '2026-12-10' });
    const completed = s.days.map((d) => d.completedPoints!);
    expect(completed).toEqual([0, 5, 5, 8, 8, 8, 8, 8, 8, 8]);
    expect(new Set(s.days.map((d) => d.scopePoints))).toEqual(new Set([20]));
    for (const d of s.days) expect(d.remainingPoints).toBe(d.scopePoints! - d.completedPoints!);
  });

  it('buckets completions in the company timezone, counting pre-start completions on day one', () => {
    const s = computeBurndown({
      ...base,
      today: '2026-12-03',
      tasks: [
        { points: 2, completedAt: new Date('2026-11-28T10:00:00Z') },
        // 20:00 UTC on Dec 1 is already Dec 2 in IST.
        { points: 3, completedAt: new Date('2026-12-01T20:00:00Z') },
        { points: 5, completedAt: null },
      ],
    });
    expect(s.days.slice(0, 3).map((d) => d.completedPoints)).toEqual([2, 5, 5]);
    const utc = computeBurndown({
      ...base,
      timeZone: 'UTC',
      today: '2026-12-03',
      tasks: [{ points: 3, completedAt: new Date('2026-12-01T20:00:00Z') }],
    });
    expect(utc.days[0]!.completedPoints).toBe(3);
  });

  it('closes completed sprints: later completions are ignored and carried-over work stays remaining', () => {
    const closedAt = ist('2026-12-08T17:00:00');
    const s = computeBurndown({
      ...base,
      today: '2026-12-20',
      closedAt,
      tasks: [...tasks, { points: 6, completedAt: ist('2026-12-09T10:00:00') }],
    });
    expect(s).toMatchObject({ scopePoints: 26, completedPoints: 8, remainingPoints: 18 });
    const closeDay = s.days.find((d) => d.date === '2026-12-08')!;
    expect(closeDay.remainingPoints).toBe(18);
    expect(s.days.filter((d) => d.date > '2026-12-08').every((d) => d.remainingPoints === null)).toBe(true);
    expect(s.days.at(-1)!.date).toBe('2026-12-10');
  });

  it('extends overrunning sprints to today (or the close day) with an ideal of zero after the end date', () => {
    const active = computeBurndown({ ...base, today: '2026-12-13' });
    expect(active.days).toHaveLength(13);
    expect(active.days.at(-1)).toMatchObject({ date: '2026-12-13', idealPoints: 0, remainingPoints: 12 });
    const late = computeBurndown({ ...base, today: '2026-12-20', closedAt: ist('2026-12-12T12:00:00') });
    expect(late.days.at(-1)).toMatchObject({ date: '2026-12-12', idealPoints: 0, remainingPoints: 12 });
  });

  it('caps the series length', () => {
    const s = computeBurndown({ ...base, endDate: null, today: '2028-12-01', maxDays: 30 });
    expect(s.days).toHaveLength(30);
    expect(s.days[0]!.date).toBe('2026-12-01');
  });
});
