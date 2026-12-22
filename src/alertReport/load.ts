import { lastValueFrom } from 'rxjs';
import { getBackendSrv } from '@grafana/runtime';
import { DAY, Firing, RULES } from './grade';
import {
  askedFrom,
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
      interval?: number;
      rules: Array<{
        type: string;
        name: string;
        uid?: string;
        query: string;
        /** Grafana's own rules: the data sources the query reads. */
        queriedDatasourceUIDs?: string[];
        duration?: number;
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
    names.has(metric) ? toFirings(await readHistory(metrics, metric, window.asked, to), window) : [];
  const [own, grafanas] = await Promise.all([read('ALERTS'), read('GRAFANA_ALERTS')]);
  const firings = [...own, ...grafanas];

  // Whether, and since when, other rulers' alerts are recorded here shows only once one has been on. Until then the
  // page says that there is no record, not that none is kept: silence looks the same.
  const logNames = (ofLogs ?? []).map((r) => r.name);
  const [logsSince, grafanaSince] = await Promise.all([
    logNames.length && names.has('ALERTS')
      ? firstRecorded(metrics, `ALERTS{alertname=~"${anyOf(logNames)}"}`, to)
      : undefined,
    names.has('GRAFANA_ALERTS') ? firstRecorded(metrics, 'GRAFANA_ALERTS', to) : undefined,
  ]);

  // An alert has been on for a while, yet none was ever recorded here: the rules run somewhere that keeps its history
  // elsewhere. A while, as the record of one that has only just started is not there yet.
  const kept = names.has('ALERTS') || !(ofMetrics ?? []).some((r) => r.active.some((f) => f.start < to - RECORD_DELAY));

  const rules: AlertRule[] = [
    ...(ofMetrics ?? []).map((r) => ({ ...r, recordedSince: kept ? from : undefined })),
    ...(ofLogs ?? []).map((r) => ({ ...r, promql: undefined, recordedSince: logsSince })),
    ...(ofGrafana ?? []).map((r) => ({ ...r, recordedSince: grafanaSince })),
  ];
  return {
    rows: buildReport(rules, firings, { names, jobs }, { now: to, historyDays: window.days }),
    historyDays: window.days,
    unread: [...(ofMetrics ? [] : [metrics]), ...(ofLogs ? [] : [logs!]), ...(ofGrafana ? [] : ['grafana'])],
  };
}

/** Until a new alert's record can surely be read. */
const RECORD_DELAY = 5 * STEP;

/** undefined when it failed: the other rules are still worth showing. A place without rules answers with none. */
async function settle<T>(p: Promise<T>): Promise<T | undefined> {
  try {
    return await p;
  } catch (e) {
    console.error('Alert report: could not read alert rules:', e);
    return undefined;
  }
}

async function get<T>(url: string, params?: Record<string, string>): Promise<T> {
  const response = await lastValueFrom(getBackendSrv().fetch<T>({ url, params, method: 'GET', showErrorAlert: false }));
  return response.data;
}

/** The rules of a data source, or Grafana's own; Grafana answers for both in Prometheus' shape. */
async function readRules(source: string, metrics = source): Promise<AlertRule[]> {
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
        every: g.interval,
        waits: r.duration ?? 0,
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

/** The window is asked for in slices, side by side: several times faster, and further from a data source's limits. */
const SLICE_DAYS = 6;

async function readHistory(uid: string, metric: HistoryMetric, asked: number, to: number): Promise<HistoryAnswers> {
  const q = historyQueries(metric, SLICE_DAYS);
  const slices = Array.from({ length: RULES.windowDays / SLICE_DAYS }, (_, i) => to - i * SLICE_DAYS * DAY);
  const sliced = async (query: string) => (await Promise.all(slices.map((at) => ask(uid, query, at)))).flat();
  const [started, ended, onBefore, onNow] = await Promise.all([
    sliced(q.started),
    sliced(q.ended),
    ask(uid, q.onBefore, asked),
    ask(uid, q.onNow, to),
  ]);
  return { started, ended, onBefore, onNow };
}

/** A pattern for any of these alert names; what is special in a pattern becomes "any character". */
function anyOf(alerts: string[]): string {
  return alerts.map((n) => n.replace(/[^\w ]/g, '.')).join('|');
}

async function firstRecorded(uid: string, selector: string, to: number): Promise<number | undefined> {
  const window = `[${RULES.windowDays}d:${COVERAGE_STEP}s]`;
  const [found] = await ask(uid, `min(min_over_time(timestamp(${selector})${window}))`, to);
  return found && Number(found.values[0][1]);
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
  const covered = (found?.values ?? []).map(([at]) => at);
  return { from, to, asked: askedFrom(covered, from), ...findHoles(covered, from, to) };
}
