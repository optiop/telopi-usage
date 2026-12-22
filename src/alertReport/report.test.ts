import { DAY, Firing } from './grade';
import { askedFrom, COVERAGE_STEP, findHoles, HistoryAnswers, toFirings } from './history';
import { AlertRule, buildReport } from './report';
import recorded from './testdata/thirty-days.json';

/**
 * Thirty days of a real cluster of ours, November and December 2026, with the
 * names of machines, pods and websites replaced. The expected grades and
 * numbers are the ones the study of PLT-335 found by other means: a script over
 * every sample, and SQL. They must not change unless the rules in grade.ts do.
 * One differs on purpose: five of the study's 42 firings of ContainerOOMKilled
 * followed a restart of the evaluator (see joinUnmarked).
 */
describe('thirty real days', () => {
  // The minutes with data, as first and last of each stretch.
  const covered = recorded.recordedDuring.flatMap(([a, b]) =>
    Array.from({ length: (b - a) / COVERAGE_STEP + 1 }, (_, i) => a + i * COVERAGE_STEP)
  );
  const { holes, days } = findHoles(covered, recorded.from, recorded.to);
  const rules = recorded.rules.map(
    (r) => ({ ...r, source: 'metrics', recordedSince: 0, active: [] }) as unknown as AlertRule
  );
  const rows = buildReport(
    rules,
    toFirings(recorded.history as unknown as HistoryAnswers, {
      from: recorded.from,
      to: recorded.to,
      asked: askedFrom(covered, recorded.from),
      holes,
    }),
    { names: new Set(recorded.metricNames), jobs: new Set(['node-exporter', 'kube-state-metrics']) },
    { now: recorded.to, historyDays: days }
  );
  const row = (name: string) => rows.find((r) => r.name === name)!;
  const named = (grade: string) =>
    rows
      .filter((r) => r.grade === grade)
      .map((r) => r.name)
      .sort();

  it.each([
    ['ContainerOOMKilled', 'on-and-off', 37, 37, 8, 12, 28],
    ['CPUThrottlingHigh', 'too-noisy', 20, 20, 5, 4, 3],
    ['MemoryAlmostFull', 'too-noisy', 18, 18, 3, 2, 10],
    ['MachineSilent', 'healthy', 15, 10, 1, 6, 14],
    ['JobFailed', 'healthy', 10, 9, 4, 0, 10],
    ['KafkaSilent', 'healthy', 1, 1, 1, 0, 1],
    ['SiteDown', 'healthy', 1, 1, 1, 0, 0],
  ])('%s is %s', (name, grade, fired, occasions, days, cameBack, short) => {
    expect(row(name)).toMatchObject({ grade, evidence: { fired, occasions, days, cameBack, short, onNow: false } });
  });

  // The study counted one occasion: both were on when its window began. Their real starts are three days apart.
  it('sees a certificate warning of days as what it is, from its real start', () => {
    const { grade, evidence } = row('CertificateExpiresSoon');
    expect(grade).toBe('healthy');
    expect(evidence).toMatchObject({ fired: 2, occasions: 2 });
    expect(evidence.longestSeconds / 86_400).toBeCloseTo(4.7, 1);
  });

  it('names the one program behind most memory kills', () => {
    expect(row('ContainerOOMKilled').evidence.culprit).toMatchObject({ label: 'container', firings: 32 });
  });

  it('tells the three blind alerts from the quiet ones and the products not in use', () => {
    expect(named('cannot-fire')).toEqual(['KafkaConsumerLagHigh', 'KafkaUnderReplicatedPartitions', 'PodNotReady']);
    expect(named('quiet')).toHaveLength(12);
    expect(named('not-in-use')).toHaveLength(25);
    expect(rows).toHaveLength(48);
  });

  it('puts what needs a look first', () => {
    expect(rows.slice(0, 6).map((r) => r.grade)).toEqual([
      'cannot-fire',
      'cannot-fire',
      'cannot-fire',
      'on-and-off',
      'too-noisy',
      'too-noisy',
    ]);
  });
});

describe('which rule a firing belongs to', () => {
  const now = 1_800_000_000;
  const rule = (over: Partial<AlertRule>): AlertRule => ({
    name: 'DiskFull',
    source: 'metrics',
    folder: 'mine',
    group: 'g',
    promql: 'disk > 90',
    labels: {},
    waits: 0,
    keepFiringFor: 0,
    recordedSince: 0,
    active: [],
    ...over,
  });
  const firing = (labels: Record<string, string>): Firing => ({
    thing: JSON.stringify(labels),
    labels: { alertname: 'DiskFull', ...labels },
    start: now - 5000,
    end: now - 4000,
  });
  const report = (rules: AlertRule[], firings: Firing[], names = ['disk']) =>
    buildReport(rules, firings, { names: new Set(names), jobs: new Set() }, { now, historyDays: 30 });
  const fired = (rows: ReturnType<typeof report>, group: string) => rows.find((r) => r.group === group)!.evidence.fired;

  it('goes by the fixed labels when two rules share a name', () => {
    const rows = report(
      [
        rule({ group: 'warning', labels: { severity: 'warning', team: '{{ $labels.team }}' } }),
        rule({ group: 'critical', labels: { severity: 'critical' } }),
      ],
      [firing({ severity: 'critical' }), firing({ severity: 'warning', team: 'shop' }), firing({ severity: 'warning' })]
    );
    expect([fired(rows, 'warning'), fired(rows, 'critical')]).toEqual([2, 1]);
  });

  it("goes by the id for Grafana's own rules, and leaves out rules that are gone", () => {
    const rows = report(
      [rule({ group: 'own' }), rule({ group: 'grafana', source: 'grafana', uid: 'u1' })],
      [firing({ grafana_rule_uid: 'u1' }), firing({ grafana_rule_uid: 'deleted' }), firing({ alertname: 'Deleted' })]
    );
    expect([fired(rows, 'own'), fired(rows, 'grafana')]).toEqual([0, 1]);
  });

  it('says what tells rules with one name apart, and nothing for a name of its own', () => {
    const rows = report(
      [
        rule({ labels: { severity: 'critical', backend: 'logs' } }),
        rule({ labels: { severity: 'critical', backend: 'traces' } }),
        rule({ name: 'Other' }),
      ],
      []
    );
    expect(rows.map((r) => r.apart)).toEqual(['logs', 'traces', undefined]);
    expect(report([rule({ group: 'a' }), rule({ group: 'b' })], []).map((r) => r.apart)).toEqual(['a', 'b']);
  });

  it('does not count a restart of the evaluator as coming back, unless the alert waits before it fires', () => {
    const before = firing({});
    const after = { ...before, start: before.end! + 200, end: before.end! + 900, unmarkedGap: 200 };
    expect(report([rule({})], [before, after])[0].evidence).toMatchObject({ fired: 1, longestSeconds: 1900 });
    expect(report([rule({ waits: 60 })], [before, after])[0].evidence).toMatchObject({ fired: 2, cameBack: 1 });
  });

  it('takes a rule of Grafana that is checked every 15 minutes as on between its checks', () => {
    const labels = { alertname: 'Slow', grafana_rule_uid: 'u' };
    const seen = Array.from({ length: 100 }, (_, i) => ({
      thing: 'a',
      labels,
      start: now - 3 * DAY + i * 900,
      end: now - 3 * DAY + i * 900,
      ...(i ? { unmarkedGap: 900 } : {}),
    }));
    const slow = rule({ name: 'Slow', uid: 'u', every: 900, waits: 1800 });
    expect(report([slow], seen)[0]).toMatchObject({ grade: 'left-on', evidence: { fired: 1 } });
    expect(report([{ ...slow, every: 60 }], seen)[0].evidence.fired).toBe(100);
  });

  it('does not count more days than the report is long', () => {
    const daily = Array.from({ length: 31 }, (_, i) => ({
      ...firing({}),
      start: now - i * DAY,
      end: now - i * DAY + 60,
    }));
    expect(report([rule({})], daily)[0].evidence.days).toBe(30);
  });

  it('does not blame a sign of life for being on all the time', () => {
    const always = { ...firing({}), start: now - 20 * DAY, end: undefined };
    expect(report([rule({ promql: 'vector(1)' })], [always])[0].grade).toBe('healthy');
    expect(report([rule({})], [always])[0].grade).toBe('left-on');
  });

  it('takes off the time an alert is kept on after it ended', () => {
    const [row] = report([rule({ keepFiringFor: 900 })], [firing({})]);
    expect(row.evidence).toMatchObject({ longestSeconds: 100, short: 1 });
  });

  it('calls a rule of the customer without data blind, not unused', () => {
    expect(report([rule({})], [], [])[0].grade).toBe('cannot-fire');
    expect(report([rule({ folder: 'telopi' })], [], [])[0].grade).toBe('not-in-use');
  });

  it('does not call a rule quiet whose recording began yesterday', () => {
    expect(report([rule({ recordedSince: now - DAY })], [])[0].grade).toBe('too-early');
    expect(report([rule({ recordedSince: now - 20 * DAY })], [])[0].grade).toBe('quiet');
  });

  it('judges a rule without recorded history only by what is on now', () => {
    const logs = rule({ promql: undefined, recordedSince: undefined });
    expect(report([logs], [firing({})])[0]).toMatchObject({ grade: 'no-history', evidence: { fired: 0 } });
    const on = { thing: 'a', labels: {}, start: now - 90_000 };
    expect(report([{ ...logs, active: [on] }], [])[0].grade).toBe('left-on');
  });
});
