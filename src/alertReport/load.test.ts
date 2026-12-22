import { of, throwError } from 'rxjs';
import { DAY } from './grade';
import { loadAlertReport } from './load';

const fetch = jest.fn();
jest.mock('@grafana/runtime', () => ({ getBackendSrv: () => ({ fetch }) }));

const now = 1_800_000_000;
const rule = (name: string, query: string, more = {}) => ({ type: 'alerting', name, query, labels: {}, ...more });
const group = (...rules: unknown[]) => ({ data: { groups: [{ name: 'g', file: 'mine', rules }] } });
const down = { alertname: 'Down', pod: 'a' };

/** Answers by address and, for queries, by the first of these texts in the query. */
function serve(over: { rules?: Record<string, unknown>; queries?: Array<[string, unknown[]]>; names?: string[] }) {
  fetch.mockImplementation(({ url, params }: { url: string; params?: Record<string, string> }) => {
    const rules = url.match(/^\/api\/prometheus\/(\w+)\/api\/v1\/rules$/);
    if (rules) {
      const answer = over.rules?.[rules[1]];
      return answer ? of({ data: answer }) : throwError(() => new Error('403'));
    }
    if (url.endsWith('/label/__name__/values')) {
      return of({ data: { data: over.names ?? ['up', 'ALERTS'] } });
    }
    if (url.endsWith('/label/job/values')) {
      return of({ data: { data: ['node'] } });
    }
    const [, result = []] = over.queries?.find(([text]) => params!.query.includes(text)) ?? [];
    return of({ data: { data: { result } } });
  });
}

const covered = {
  metric: {},
  values: Array.from({ length: 30 * 288 }, (_, i) => [now - 30 * DAY + i * 300, '1']),
};

beforeEach(() => fetch.mockReset());

it('reads rules and history through the data source and grades them', async () => {
  serve({
    rules: {
      metrics: group(rule('Down', 'up == 0'), rule('Blind', 'gone > 1'), { type: 'recording', name: 'x', query: 'up' }),
      grafana: group(),
    },
    queries: [
      ['group(', [covered]],
      ['ALERTS_FOR_STATE - ignoring', [{ metric: down, values: [[now - 2 * DAY, String(now - 2 * DAY)]] }]],
      ['(timestamp(', [{ metric: down, values: [[now - DAY + 60, String(now - DAY)]] }]],
    ],
  });
  const report = await loadAlertReport({ metrics: 'metrics' }, now * 1000);
  expect(report.rows.map((r) => [r.name, r.grade])).toEqual([
    ['Blind', 'cannot-fire'],
    ['Down', 'left-on'],
  ]);
  expect(report).toMatchObject({ historyDays: 30, unread: [] });
  for (const [request] of fetch.mock.calls) {
    expect(request).toMatchObject({
      method: 'GET',
      url: expect.stringMatching(/^\/api\/(prometheus|datasources\/proxy\/uid)\//),
    });
  }
});

it('still shows the rest when some rules cannot be read, and says which', async () => {
  serve({ rules: { metrics: group(rule('Down', 'up == 0')) }, queries: [['group(', [covered]]] });
  const report = await loadAlertReport({ metrics: 'metrics', logs: 'logs' }, now * 1000);
  expect(report.rows.map((r) => r.grade)).toEqual(['quiet']);
  expect(report.unread).toEqual(['logs', 'grafana']);
});

it('has no grade for alerts on logs until one of them is recorded', async () => {
  const rules = { metrics: group(), grafana: group(), logs: group(rule('ManyErrors', 'sum(rate({a="b"}[5m])) > 5')) };
  serve({ rules, queries: [['group(', [covered]]] });
  expect((await loadAlertReport({ metrics: 'metrics', logs: 'logs' }, now * 1000)).rows[0].grade).toBe('no-history');
  serve({
    rules,
    queries: [
      ['group(', [covered]],
      ['alertname=~"ManyErrors"', [{ metric: {}, value: [now, String(now - 20 * DAY)] }]],
    ],
  });
  expect((await loadAlertReport({ metrics: 'metrics', logs: 'logs' }, now * 1000)).rows[0].grade).toBe('quiet');
});

it("judges Grafana's own rules by their query, when it is for this data source", async () => {
  serve({
    names: ['up', 'GRAFANA_ALERTS'],
    rules: {
      metrics: group(),
      grafana: group(
        rule('Blind', 'gone', { uid: 'a', queriedDatasourceUIDs: ['metrics'] }),
        rule('Elsewhere', 'gone', { uid: 'b', queriedDatasourceUIDs: ['other'] })
      ),
    },
    queries: [
      ['group(', [covered]],
      ['timestamp(GRAFANA_ALERTS)', [{ metric: {}, value: [now, String(now - 20 * DAY)] }]],
    ],
  });
  const { rows } = await loadAlertReport({ metrics: 'metrics' }, now * 1000);
  expect(rows.map((r) => [r.name, r.grade])).toEqual([
    ['Blind', 'cannot-fire'],
    ['Elsewhere', 'quiet'],
  ]);
});

it('asks for the history in slices that meet, and counts what lies on an edge once', async () => {
  const edge = now - 12 * DAY;
  serve({
    rules: { metrics: group(rule('Down', 'up == 0', { duration: 60 })), grafana: group() },
    queries: [['group(', [covered]]],
  });
  const others = fetch.getMockImplementation()!;
  fetch.mockImplementation((request: { params?: Record<string, string> }) => {
    const { query = '', time } = request.params ?? {};
    const slice = Number(time);
    const within = (at: number, value: number) =>
      at <= slice && at >= slice - 6 * DAY ? [{ metric: down, values: [[at, String(value)]] }] : [];
    if (query.includes('ALERTS_FOR_STATE - ignoring')) {
      return of({ data: { data: { result: within(edge, edge - 60) } } });
    }
    if (query.startsWith('(timestamp(')) {
      return of({ data: { data: { result: within(edge + 600, edge + 540) } } });
    }
    return others(request);
  });
  const { rows } = await loadAlertReport({ metrics: 'metrics' }, now * 1000);
  expect(rows[0].evidence).toMatchObject({ fired: 1, longestSeconds: 540, onNow: false });
  const times = fetch.mock.calls
    .filter(([r]) => r.params?.query?.startsWith('(timestamp('))
    .map(([r]) => (now - Number(r.params.time)) / DAY);
  expect([...new Set(times)].sort((a, b) => a - b)).toEqual([0, 6, 12, 18, 24]);
});

it('knows rules whose alerts are recorded elsewhere, but not from one that has only just started', async () => {
  const on = (minutes: number) => ({
    alerts: [{ labels: down, state: 'firing', activeAt: new Date((now - minutes * 60) * 1000).toISOString() }],
  });
  const grade = async (minutes: number) => {
    serve({
      names: ['up'],
      rules: { metrics: group(rule('Down', 'up == 0', on(minutes))), grafana: group() },
      queries: [['group(', [covered]]],
    });
    return (await loadAlertReport({ metrics: 'metrics' }, now * 1000)).rows[0].grade;
  };
  expect(await grade(60)).toBe('no-history');
  expect(await grade(2)).not.toBe('no-history');
});
