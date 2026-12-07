import { Prisma } from '@prisma/client';
import {
  TIMER_CAP_MINUTES,
  countWeekdays,
  currentWeekStart,
  formatClock,
  formatDuration,
  parseDurationInput,
  roundUpToMinutes,
  timerDuration,
  weekDates,
  weekStartOf,
  zonedDayStart,
  zonedIsoDate,
  zonedTimeToUtc,
} from '@splec/shared';
import {
  aggregateReport,
  describeTiming,
  resolveTiming,
  utilization,
  type MemberRates,
  type ReportGroup,
} from './time.utils';

describe('weeks in the company timezone', () => {
  it('starts weeks on Monday', () => {
    expect(weekStartOf('2026-12-07')).toBe('2026-12-07'); // Monday
    expect(weekStartOf('2026-12-09')).toBe('2026-12-07'); // Wednesday
    expect(weekStartOf('2026-12-13')).toBe('2026-12-07'); // Sunday belongs to the week that started on Monday
    expect(weekStartOf('2027-01-01')).toBe('2026-12-28'); // across a year boundary
    expect(weekDates('2026-12-07')).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
  });

  it('resolves the current week from the company timezone, not UTC', () => {
    const sundayEveningUtc = new Date('2026-12-06T20:00:00Z');
    expect(zonedIsoDate(sundayEveningUtc, 'Asia/Kolkata')).toBe('2026-12-07'); // already Monday 01:30 in India
    expect(currentWeekStart('Asia/Kolkata', sundayEveningUtc)).toBe('2026-12-07');
    expect(currentWeekStart('UTC', sundayEveningUtc)).toBe('2026-11-30');
    expect(currentWeekStart('America/Los_Angeles', sundayEveningUtc)).toBe('2026-11-30'); // Sunday noon in LA
  });

  it('converts local wall times to UTC instants (DST-safe)', () => {
    expect(zonedDayStart('2026-12-07', 'Asia/Kolkata').toISOString()).toBe('2026-12-06T18:30:00.000Z');
    expect(zonedTimeToUtc('2026-12-07', '09:00', 'Asia/Kolkata').toISOString()).toBe(
      '2026-12-07T03:30:00.000Z',
    );
    expect(zonedTimeToUtc('2026-03-07', '09:00', 'America/New_York').toISOString()).toBe(
      '2026-03-07T14:00:00.000Z',
    ); // EST
    expect(zonedTimeToUtc('2026-03-08', '09:00', 'America/New_York').toISOString()).toBe(
      '2026-03-08T13:00:00.000Z',
    ); // EDT
    expect(zonedTimeToUtc('2026-11-01', '01:30', 'America/New_York').toISOString()).toBe(
      '2026-11-01T05:30:00.000Z',
    ); // first 01:30
  });

  it('counts weekdays for capacity', () => {
    expect(countWeekdays('2026-12-07', '2026-12-13')).toBe(5);
    expect(countWeekdays('2026-12-12', '2026-12-13')).toBe(0);
    expect(countWeekdays('2026-12-01', '2026-12-31')).toBe(23);
  });
});

describe('durations', () => {
  it('rounds timer durations up to the minute with a 1 minute minimum', () => {
    expect(roundUpToMinutes(0)).toBe(1);
    expect(roundUpToMinutes(59_000)).toBe(1);
    expect(roundUpToMinutes(60_000)).toBe(1);
    expect(roundUpToMinutes(60_001)).toBe(2);
    expect(roundUpToMinutes(90 * 60_000)).toBe(90);
    expect(roundUpToMinutes(-5_000)).toBe(1);
  });

  it('caps forgotten timers at 16 hours', () => {
    const start = new Date('2026-12-07T03:30:00Z');
    const long = timerDuration(start, new Date(start.getTime() + 20 * 3600_000));
    expect(long).toEqual({
      minutes: TIMER_CAP_MINUTES,
      capped: true,
      endedAt: new Date(start.getTime() + 16 * 3600_000),
    });
    const justUnder = timerDuration(start, new Date(start.getTime() + (16 * 60 - 1) * 60_000 + 30_000));
    expect(justUnder).toMatchObject({ minutes: 960, capped: false });
    expect(timerDuration(start, new Date(start.getTime() + 16 * 3600_000 + 1_000))).toMatchObject({
      minutes: 960,
      capped: true,
    });
    expect(timerDuration(start, new Date(start.getTime() + 61_000))).toMatchObject({
      minutes: 2,
      capped: false,
    });
  });

  it('parses human durations', () => {
    const cases: [string, number | null][] = [
      ['1h 30m', 90],
      ['1h30', 90],
      ['1H 30M', 90],
      ['90m', 90],
      ['45 min', 45],
      ['1 hr 15 mins', 75],
      ['2h', 120],
      ['1.5', 90],
      ['1,5', 90],
      ['.25', 15],
      ['1:30', 90],
      ['0:05', 5],
      ['', null],
      ['abc', null],
      ['1 30', null],
      ['0', null],
      ['0m', null],
      ['12:75', null],
    ];
    for (const [input, expected] of cases)
      expect([input, parseDurationInput(input)]).toEqual([input, expected]);
  });

  it('formats durations and clocks', () => {
    expect(formatDuration(90)).toBe('1h 30m');
    expect(formatDuration(45)).toBe('45m');
    expect(formatDuration(120)).toBe('2h');
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(null)).toBe('—');
    expect(formatClock(3725)).toBe('01:02:05');
    expect(formatClock(90_000)).toBe('25:00:00');
  });
});

describe('manual entry timing', () => {
  const tz = 'Asia/Kolkata';

  it('stores clock ranges as company-timezone instants', () => {
    const t = resolveTiming({ date: '2026-12-07', startTime: '09:00', endTime: '10:30' }, tz)!;
    expect(t).toEqual({
      date: '2026-12-07',
      startedAt: new Date('2026-12-07T03:30:00Z'),
      endedAt: new Date('2026-12-07T05:00:00Z'),
      durationMinutes: 90,
    });
    expect(describeTiming(t.startedAt, t.endedAt, tz)).toEqual({
      date: '2026-12-07',
      startTime: '09:00',
      endTime: '10:30',
    });
  });

  it('stores duration-only entries from local midnight without clock times', () => {
    const t = resolveTiming({ date: '2026-12-07', durationMinutes: 45 }, tz)!;
    expect(t.startedAt.toISOString()).toBe('2026-12-06T18:30:00.000Z');
    expect(t.durationMinutes).toBe(45);
    expect(describeTiming(t.startedAt, t.endedAt, tz)).toEqual({
      date: '2026-12-07',
      startTime: null,
      endTime: null,
    });
  });

  it('moves entries to another day keeping clock time and duration', () => {
    const current = { startedAt: new Date('2026-12-07T03:30:00Z'), durationMinutes: 90 };
    const moved = resolveTiming({ date: '2026-12-09' }, tz, current)!;
    expect(moved.startedAt.toISOString()).toBe('2026-12-09T03:30:00.000Z');
    expect(moved.durationMinutes).toBe(90);
    const durationOnly = resolveTiming({ durationMinutes: 30 }, tz, current)!;
    expect(durationOnly).toMatchObject({
      date: '2026-12-07',
      durationMinutes: 30,
      startedAt: new Date('2026-12-06T18:30:00Z'),
    });
    expect(resolveTiming({}, tz, current)).toBeNull();
  });
});

describe('report aggregation', () => {
  const rates = new Map<string, MemberRates>([
    ['m1', { billable: new Prisma.Decimal('2000'), cost: new Prisma.Decimal('800') }],
  ]);
  const groups: ReportGroup[] = [
    { membershipId: 'm1', projectId: 'p1', taskId: 't1', isBillable: true, day: '2026-12-07', minutes: 120 },
    { membershipId: 'm1', projectId: 'p1', taskId: null, isBillable: false, day: '2026-12-08', minutes: 60 },
    { membershipId: 'm2', projectId: 'p1', taskId: 't1', isBillable: true, day: '2026-12-07', minutes: 30 },
    { membershipId: 'm1', projectId: null, taskId: null, isBillable: true, day: '2026-12-07', minutes: 45 },
  ];
  const days = ['2026-12-07', '2026-12-08', '2026-12-09'];

  it('sums minutes, billable amounts and costs per group, member and day', () => {
    const r = aggregateReport(groups, (g) => g.projectId ?? 'none', rates, days);
    const p1 = r.rows.get('p1')!;
    expect([p1.minutes, p1.billableMinutes, p1.billableAmount.toFixed(2), p1.cost.toFixed(2)]).toEqual([
      210,
      150,
      '4000.00',
      '2400.00',
    ]);
    const none = r.rows.get('none')!;
    expect([
      none.minutes,
      none.billableMinutes,
      none.billableAmount.toFixed(2),
      none.cost.toFixed(2),
    ]).toEqual([45, 45, '1500.00', '600.00']);
    expect([
      r.totals.minutes,
      r.totals.billableMinutes,
      r.totals.billableAmount.toFixed(2),
      r.totals.cost.toFixed(2),
    ]).toEqual([255, 195, '5500.00', '3000.00']);
    expect(r.members.get('m2')).toMatchObject({ minutes: 30, billableMinutes: 30 });
    expect(r.daily).toEqual([
      { date: '2026-12-07', minutes: 195, billableMinutes: 195 },
      { date: '2026-12-08', minutes: 60, billableMinutes: 0 },
      { date: '2026-12-09', minutes: 0, billableMinutes: 0 },
    ]);
    expect([...r.missingBillableRate]).toEqual(['m2']);
    expect([...r.missingCostRate]).toEqual(['m2']);
  });

  it('groups by task', () => {
    const r = aggregateReport(groups, (g) => g.taskId ?? 'none', rates, days);
    expect(r.rows.get('t1')).toMatchObject({ minutes: 150, billableMinutes: 150 });
    expect(r.rows.get('none')).toMatchObject({ minutes: 105, billableMinutes: 45 });
  });

  it('keeps money exact for odd minute counts', () => {
    const r = aggregateReport(
      [
        {
          membershipId: 'm1',
          projectId: 'p1',
          taskId: null,
          isBillable: true,
          day: '2026-12-07',
          minutes: 7,
        },
      ],
      () => 'p1',
      rates,
      days,
    );
    expect(r.totals.billableAmount.toFixed(2)).toBe('233.33'); // 7/60 × 2000
  });

  it('prorates weekly capacity over weekdays for utilization', () => {
    expect(utilization(1200, 600, 40, 5)).toEqual({
      capacityMinutes: 2400,
      utilizationPercent: 50,
      billablePercent: 50,
    });
    expect(utilization(600, 0, 40, 1)).toEqual({
      capacityMinutes: 480,
      utilizationPercent: 125,
      billablePercent: 0,
    });
    expect(utilization(0, 0, 40, 5)).toEqual({
      capacityMinutes: 2400,
      utilizationPercent: 0,
      billablePercent: null,
    });
    expect(utilization(300, 0, null, 5)).toEqual({
      capacityMinutes: null,
      utilizationPercent: null,
      billablePercent: 0,
    });
  });
});
