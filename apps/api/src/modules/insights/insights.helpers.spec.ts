import {
  addMonths,
  buildMonthlyFinance,
  buildTaskTrend,
  cashProfit,
  daysBetween,
  fillMonthlyCounts,
  formatAmount,
  monthBuckets,
  parseTaskKey,
  progressPercent,
  resolvePeriod,
  startOfWeek,
  todayInTz,
  weekBuckets,
  zonedStartOfDay,
} from './insights.helpers';
import { normalizeDashboardLayout, widgetAllowed, DASHBOARD_WIDGET_IDS } from '@splec/shared';

describe('insights helpers', () => {
  it('computes today in the company timezone', () => {
    const instant = new Date('2026-01-31T20:00:00Z'); // 01:30 on Feb 1 in India
    expect(todayInTz('Asia/Kolkata', instant)).toBe('2026-02-01');
    expect(todayInTz('UTC', instant)).toBe('2026-01-31');
  });

  it('converts local midnight to UTC', () => {
    expect(zonedStartOfDay('2026-02-01', 'Asia/Kolkata').toISOString()).toBe('2026-01-31T18:30:00.000Z');
    expect(zonedStartOfDay('2026-07-01', 'America/New_York').toISOString()).toBe('2026-07-01T04:00:00.000Z');
  });

  it('defaults the period to month-to-date and respects explicit bounds', () => {
    expect(resolvePeriod({}, '2026-03-17')).toEqual({ from: '2026-03-01', to: '2026-03-17' });
    expect(resolvePeriod({ from: '2026-01-05' }, '2026-03-17')).toEqual({ from: '2026-01-05', to: '2026-03-17' });
    expect(resolvePeriod({ to: '2025-12-20' }, '2026-03-17')).toEqual({ from: '2025-12-01', to: '2025-12-20' });
  });

  it('adds months clamping to the end of the month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-03-01', -12)).toBe('2025-03-01');
  });

  it('builds 12 month buckets across a year boundary', () => {
    const b = monthBuckets('2026-02-10', 12);
    expect(b).toHaveLength(12);
    expect(b[0]).toEqual({ key: '2025-03', label: 'Mar 25', start: '2025-03-01' });
    expect(b[11]).toEqual({ key: '2026-02', label: 'Feb 26', start: '2026-02-01' });
  });

  it('builds Monday-based week buckets', () => {
    expect(startOfWeek('2026-12-06')).toBe('2026-11-30'); // Sunday → previous Monday
    expect(startOfWeek('2026-12-07')).toBe('2026-12-07');
    const w = weekBuckets('2026-12-09', 8);
    expect(w).toHaveLength(8);
    expect(w[7]!.weekStart).toBe('2026-12-07');
    expect(w[0]!.weekStart).toBe('2026-10-19');
    expect(w[7]!.label).toBe('7 Dec');
  });

  it('merges monthly finance series with a cash-basis profit and fills gaps', () => {
    const buckets = monthBuckets('2026-03-01', 3);
    const series = buildMonthlyFinance(
      buckets,
      [{ month: '2026-01', total: '1000.50' }],
      [{ month: '2026-01', total: '800' }, { month: '2026-03', total: '200.25' }],
      [{ month: '2026-01', total: '300.10' }, { month: '2026-02', total: '50' }],
    );
    expect(series).toEqual([
      { month: '2026-01', label: 'Jan 26', invoiced: '1000.50', collected: '800.00', expenses: '300.10', profit: '499.90' },
      { month: '2026-02', label: 'Feb 26', invoiced: '0.00', collected: '0.00', expenses: '50.00', profit: '-50.00' },
      { month: '2026-03', label: 'Mar 26', invoiced: '0.00', collected: '200.25', expenses: '0.00', profit: '200.25' },
    ]);
  });

  it('calculates profit with exact decimals', () => {
    expect(cashProfit('0.3', '0.1')).toBe('0.20');
    expect(cashProfit(null, '10')).toBe('-10.00');
  });

  it('fills monthly counts and weekly trends', () => {
    const months = monthBuckets('2026-02-01', 2);
    expect(fillMonthlyCounts(months, [{ month: '2026-02', count: BigInt(3) }]).map((m) => m.count)).toEqual([0, 3]);
    const weeks = weekBuckets('2026-12-07', 2);
    expect(buildTaskTrend(weeks, [{ week: '2026-12-07', count: 4 }], [{ week: '2026-11-30', count: 2 }])).toEqual([
      { weekStart: '2026-11-30', label: '30 Nov', created: 0, completed: 2 },
      { weekStart: '2026-12-07', label: '7 Dec', created: 4, completed: 0 },
    ]);
  });

  it('computes progress, day differences and task keys', () => {
    expect(progressPercent(1, 3)).toBe(33);
    expect(progressPercent(0, 0)).toBe(0);
    expect(daysBetween('2026-02-27', '2026-03-02')).toBe(3);
    expect(parseTaskKey('wr-12')).toEqual({ code: 'WR', number: 12 });
    expect(parseTaskKey('hello world')).toBeNull();
  });

  it('formats INR amounts with Indian grouping', () => {
    expect(formatAmount('150000', 'INR')).toBe('₹1,50,000.00');
  });
});

describe('dashboard layout', () => {
  it('falls back to the default layout and appends new widgets', () => {
    expect(normalizeDashboardLayout(null).widgets.map((w) => w.id)).toEqual(DASHBOARD_WIDGET_IDS);
    const stored = { widgets: [{ id: 'alerts', visible: false }, { id: 'kpis', visible: true }] };
    const layout = normalizeDashboardLayout(stored);
    expect(layout.widgets.slice(0, 2)).toEqual(stored.widgets);
    expect(layout.widgets).toHaveLength(DASHBOARD_WIDGET_IDS.length);
  });

  it('ignores corrupt stored layouts', () => {
    expect(normalizeDashboardLayout({ widgets: [{ id: 'nope', visible: true }] }).widgets).toHaveLength(DASHBOARD_WIDGET_IDS.length);
  });

  it('filters widgets by permission', () => {
    expect(widgetAllowed('finance-trend', ['dashboard.view'])).toBe(false);
    expect(widgetAllowed('finance-trend', ['finance.reports'])).toBe(true);
    expect(widgetAllowed('my-tasks', [])).toBe(true);
  });
});
