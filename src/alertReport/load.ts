import { lastValueFrom } from 'rxjs';
import { getBackendSrv } from '@grafana/runtime';
import { DAY, Firing, RULES } from './grade';
import {
  COVERAGE_STEP,
  findHoles,
  HistoryAnswers,
  HistoryMetric,
  historyQueries,
  Sample,
  STEP,
  toFirings,
  Window,
} from './history';
import { AlertRule, buildReport, ReportRow } from './report';

/**
 * Reads what the report card needs from this Grafana and its data sources, as
 * the person who looks at it. Nothing else: it must work in a Grafana that
 * Telopi does not run (PLT-335).
 */

export interface Sources {
  /** UID of the Prometheus or Mimir data source with the metrics and the alert history. */
  metrics: string;
  /** UID of a Loki data source whose alert rules to include. */
  logs?: string;
}

export interface AlertReport {
  rows: ReportRow[];
  /** Days of the window with any history. */
  historyDays: number;
  /** Rules that could not be read, by where they are kept. */
  unread: string[];
}

interface RulesResponse {
  data: {
    groups: Array<{
      name: string;
      file: string;
      rules: Array<{
        type: string;
        name: string;
        uid?: string;
        query: string;
        /** Grafana's own rules: the data sources the query reads. */
        queriedDatasourceUIDs?: string[];
        keepFiringFor?: number;
        labels?: Record<string, string>;
        alerts?: Array<{ labels: Record<string, string>; state: string; activeAt?: string }> | null;
      }>;
    }>;
  };
}

export async function loadAlertReport(sources: Sources, now = Date.now()): Promise<AlertReport> {
  const to = Math.floor(now / 1000 / STEP) * STEP;
  const from = to - RULES.windowDays * DAY;
  const { metrics, logs } = sources;

  const [names, jobs, ofMetrics, ofLogs, ofGrafana] = await Promise.all([
    labelValues(metrics, '__name__', from, to),
    labelValues(metrics, 'job', from, to),
    settle(readRules(metrics)),
    logs ? settle(readRules(logs)) : [],
    settle(readRules('grafana', metrics)),
  ]);

  const window = await readWindow(metrics, names, from, to);
  const read = async (metric: HistoryMetric) =>
    names.has(metric) ? toFirings(await readHistory(metrics, metric, from, to), window) : [];
  const [own, grafanas] = await Promise.all([read('ALERTS'), read('GRAFANA_ALERTS')]);
  const firings = [...own, ...grafanas];

  // Loki records its alerts only when told to write them to a Prometheus; one trace of one is proof.
  const logNames = (ofLogs ?? []).map((r) => r.name);
  const logsRecorded = logNames.length > 0 && (await anyRecorded(metrics, logNames, to));

  const rules = [
    ...(ofMetrics ?? []).map((r) => ({ ...r, recorded: true })),
    ...(ofLogs ?? []).map((r) => ({ ...r, promql: undefined, recorded: logsRecorded })),
    ...(ofGrafana ?? []).map((r) => ({ ...r, recorded: names.has('GRAFANA_ALERTS') })),
  ];
  return {
    rows: buildReport(rules, firings, { names, jobs }, { now: to, historyDays: window.days }),
    historyDays: window.days,
    unread: [...(ofMetrics ? [] : [metrics]), ...(ofLogs ? [] : [logs!]), ...(ofGrafana ? [] : ['grafana'])],
  };
}

/** undefined when it failed: the other rules are still worth showing. */
async function settle<T>(p: Promise<T>): Promise<T | undefined> {
  try {
    return await p;
  } catch {
    return undefined;
  }
}

async function get<T>(url: string, params?: Record<string, string>): Promise<T> {
  const response = await lastValueFrom(getBackendSrv().fetch<T>({ url, params, method: 'GET', showErrorAlert: false }));
  return response.data;
}

/** The rules of a data source, or Grafana's own; Grafana answers for both in Prometheus' shape. */
async function readRules(source: string, metrics = source): Promise<Array<Omit<AlertRule, 'recorded'>>> {
  const answer = await get<RulesResponse>(`/api/prometheus/${encodeURIComponent(source)}/api/v1/rules`);
  return answer.data.groups.flatMap((g) =>
    g.rules
      .filter((r) => r.type === 'alerting')
      .map((r) => ({
        name: r.name,
        source,
        folder: g.file,
        group: g.name,
        uid: r.uid,
        // A query Grafana joined from several, or for another data source, is not PromQL for this one.
        promql: (r.queriedDatasourceUIDs ?? [source]).every((uid) => uid === metrics) ? r.query : undefined,
        labels: r.labels ?? {},
        keepFiringFor: r.keepFiringFor ?? 0,
        active: (r.alerts ?? []).flatMap(activeFiring),
      }))
  );
}

function activeFiring(a: { labels: Record<string, string>; state: string; activeAt?: string }): Firing[] {
  // Grafana says "Alerting" where Prometheus says "firing", with a reason behind it at times.
  const on = a.state === 'firing' || /^alerting( \(.*\))?$/i.test(a.state);
  const start = Date.parse(a.activeAt ?? '') / 1000;
  return on && Number.isFinite(start) ? [{ thing: JSON.stringify(a.labels), labels: a.labels, start }] : [];
}

interface QueryResponse {
  data: {
    result: Array<{ metric: Record<string, string>; value?: [number, string]; values?: Array<[number, string]> }>;
  };
}

async function ask(uid: string, query: string, time: number): Promise<Sample[]> {
  const answer = await get<QueryResponse>(`/api/datasources/proxy/uid/${encodeURIComponent(uid)}/api/v1/query`, {
    query,
    time: String(time),
  });
  return answer.data.result.map((r) => ({ metric: r.metric, values: r.values ?? (r.value ? [r.value] : []) }));
}

async function labelValues(uid: string, label: string, from: number, to: number): Promise<Set<string>> {
  const answer = await get<{ data: string[] }>(
    `/api/datasources/proxy/uid/${encodeURIComponent(uid)}/api/v1/label/${label}/values`,
    { start: String(from), end: String(to) }
  );
  return new Set(answer.data);
}

async function readHistory(uid: string, metric: HistoryMetric, from: number, to: number): Promise<HistoryAnswers> {
  const q = historyQueries(metric, RULES.windowDays);
  const [started, ended, onBefore, onNow] = await Promise.all([
    ask(uid, q.started, to),
    ask(uid, q.ended, to),
    ask(uid, q.onBefore, from),
    ask(uid, q.onNow, to),
  ]);
  return { started, ended, onBefore, onNow };
}

async function anyRecorded(uid: string, alerts: string[], to: number): Promise<boolean> {
  const names = alerts.map((n) => n.replace(/[^\w ]/g, '.')).join('|');
  const found = await ask(uid, `count(count_over_time(ALERTS{alertname=~"${names}"}[${RULES.windowDays}d]))`, to);
  return found.length > 0;
}

async function readWindow(
  uid: string,
  names: Set<string>,
  from: number,
  to: number
): Promise<Window & { days: number }> {
  // `up` is written at every scrape. Without it (data pushed by other means), a handful of others must do.
  const probes = names.has('up') ? ['up'] : [...names].filter((n) => /^\w+$/.test(n) && !/ALERTS/.test(n)).slice(0, 20);
  const [found] = probes.length
    ? await ask(uid, `group({__name__=~"${probes.join('|')}"})[${RULES.windowDays}d:${COVERAGE_STEP}s]`, to)
    : [];
  return {
    from,
    to,
    ...findHoles(
      (found?.values ?? []).map(([at]) => at),
      from,
      to
    ),
  };
}
