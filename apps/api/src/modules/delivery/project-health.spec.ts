import { computeProjectHealth, type ProjectHealthInput } from './project-health';

const now = new Date('2026-06-15T10:00:00Z');
const base = (over: Partial<ProjectHealthInput> = {}): ProjectHealthInput => ({
  status: 'IN_PROGRESS',
  startDate: new Date('2026-06-01'),
  dueDate: new Date('2026-07-01'),
  createdAt: new Date('2026-06-01'),
  completedAt: null,
  tasks: { total: 10, done: 5, overdueOpen: 0 },
  milestones: { total: 2, completed: 1, missed: 0 },
  budget: 100_000,
  spent: 30_000,
  openBugs: {},
  workload: { membersWithOpenTasks: 3, overloaded: [] },
  ...over,
});
const ind = (h: ReturnType<typeof computeProjectHealth>, key: string) => h.indicators.find((i) => i.key === key)!;

describe('computeProjectHealth', () => {
  it('scores an on-track project as healthy with all indicators good', () => {
    const h = computeProjectHealth(base(), { now });
    expect(h.status).toBe('healthy');
    expect(h.score).toBeGreaterThanOrEqual(90);
    expect(h.indicators.map((i) => i.key)).toEqual(['task_completion', 'milestones', 'deadline_adherence', 'budget', 'open_bugs', 'team_workload']);
    expect(h.indicators.every((i) => i.status === 'good')).toBe(true);
    expect(h.warnings).toEqual([]);
  });

  it('marks indicators n/a and excludes them from the score when data is missing', () => {
    const h = computeProjectHealth(
      base({ tasks: { total: 0, done: 0, overdueOpen: 0 }, milestones: { total: 0, completed: 0, missed: 0 }, budget: null, workload: { membersWithOpenTasks: 0, overloaded: [] } }),
      { now },
    );
    expect(ind(h, 'task_completion').status).toBe('na');
    expect(ind(h, 'milestones').value).toBeNull();
    expect(ind(h, 'budget').detail).toBe('No budget set');
    expect(h.score).toBe(100);
  });

  it('penalises work lagging behind elapsed time', () => {
    const h = computeProjectHealth(base({ tasks: { total: 10, done: 1, overdueOpen: 0 } }), { now: new Date('2026-06-27T00:00:00Z') });
    expect(ind(h, 'task_completion').status).toBe('critical');
    expect(h.warnings.some((w) => w.startsWith('Work is behind schedule'))).toBe(true);
  });

  it('flags a project past its due date and overdue tasks as critical', () => {
    const h = computeProjectHealth(
      base({ dueDate: new Date('2026-06-10'), tasks: { total: 10, done: 4, overdueOpen: 6 }, milestones: { total: 2, completed: 0, missed: 2 } }),
      { now },
    );
    expect(ind(h, 'deadline_adherence').score).toBe(0);
    expect(h.warnings).toContain('Project is 5 days past its due date');
    expect(h.warnings).toContain('2 milestones missed or overdue');
    expect(h.status).toBe('critical');
  });

  it('computes budget consumption and overrun warnings', () => {
    const over = computeProjectHealth(base({ spent: 120_000 }), { now });
    expect(ind(over, 'budget').value).toBe(120);
    expect(ind(over, 'budget').status).toBe('critical');
    expect(over.warnings).toContain('Budget overrun: 120% of budget spent');
    const ahead = computeProjectHealth(base({ spent: 85_000 }), { now });
    expect(ahead.warnings).toContain('Spending (85%) is ahead of progress (50%)');
  });

  it('weights open bugs by severity', () => {
    const minor = computeProjectHealth(base({ openBugs: { MINOR: 2 } }), { now });
    const blocker = computeProjectHealth(base({ openBugs: { BLOCKER: 2 } }), { now });
    expect(ind(minor, 'open_bugs').score).toBe(94);
    expect(ind(blocker, 'open_bugs').score).toBe(50);
    expect(ind(blocker, 'open_bugs').detail).toBe('2 open bugs (2 blocker)');
    expect(blocker.warnings).toContain('2 blocker/critical bugs open');
  });

  it('flags overloaded members', () => {
    const h = computeProjectHealth(base({ workload: { membersWithOpenTasks: 2, overloaded: [{ name: 'Asha', openTasks: 22 }] } }), { now });
    expect(ind(h, 'team_workload').value).toBe(1);
    expect(h.warnings).toContain('Asha has 22 open tasks (limit 15)');
  });

  it('honours custom weights', () => {
    const input = base({ openBugs: { BLOCKER: 4 } });
    const onlyBugs = computeProjectHealth(input, { now, weights: { task_completion: 0, deadline_adherence: 0, milestones: 0, budget: 0, team_workload: 0, open_bugs: 1 } });
    expect(onlyBugs.score).toBe(0);
    expect(onlyBugs.status).toBe('critical');
  });

  it('caps status at at_risk when a heavy indicator is critical', () => {
    const h = computeProjectHealth(base({ spent: 200_000 }), { now });
    expect(ind(h, 'budget').status).toBe('critical');
    expect(h.score).toBeGreaterThanOrEqual(75);
    expect(h.status).toBe('at_risk');
  });

  it('does not penalise a completed project for its due date passing', () => {
    const h = computeProjectHealth(
      base({ status: 'COMPLETED', dueDate: new Date('2026-06-10'), completedAt: new Date('2026-06-09'), tasks: { total: 10, done: 10, overdueOpen: 0 } }),
      { now },
    );
    expect(ind(h, 'deadline_adherence').score).toBe(100);
    expect(h.status).toBe('healthy');
  });
});
