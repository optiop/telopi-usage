import { Firing, MINUTE } from './grade';

/**
 * Turns the history Prometheus-like data sources keep of alerts into firings.
 *
 * The rule evaluator writes ALERTS (1 while an alert is pending or firing) and
 * ALERTS_FOR_STATE (the time its condition became true). Reading every sample
 * of 30 days would be megabytes, so the data source is asked only for the
 * minutes in which something started or ended.
 */

export const STEP = MINUTE;

/** The metric alerts are recorded in: ALERTS, or Grafana's own for the rules Grafana runs. */
export type HistoryMetric = 'ALERTS' | 'GRAFANA_ALERTS';

export interface Sample {
  metric: Record<string, string>;
  /** [Unix seconds, value], as the Prometheus API gives them. */
  values: Array<[number, string]>;
}

export interface HistoryAnswers {
  started: Sample[];
  ended: Sample[];
  /** On when the window begins, and on now. */
  onBefore: Sample[];
  onNow: Sample[];
}

export function historyQueries(metric: HistoryMetric, days: number): Record<keyof HistoryAnswers, string> {
  // Grafana also records "no data" and "error" as firing; those are not the alert's own condition.
  // "alerting" and "recovering" are one firing, so the label that tells them apart goes.
  const firing = (offset = '') =>
    metric === 'ALERTS'
      ? `ALERTS{alertstate="firing"}${offset}`
      : `max without (grafana_alertstate) (GRAFANA_ALERTS{alertstate="firing",grafana_alertstate=~"alerting|recovering"}${offset})`;
  const earlier = firing(` offset ${STEP}s`);
  const range = `[${days}d:${STEP}s]`;
  // ALERTS_FOR_STATE's value tells a firing that went on through a hole in the history from a new one.
  const since = (on: string) => (metric === 'ALERTS' ? `ALERTS_FOR_STATE and ignoring (alertstate) (${on})` : on);
  return {
    started: `(${since(`${firing()} unless ${earlier}`)})${range}`,
    ended: `(${earlier} unless ${firing()})${range}`,
    onBefore: since(firing()),
    onNow: since(firing()),
  };
}

export interface Window {
  from: number;
  to: number;
  /** Stretches [from, to] in which nothing was recorded. */
  holes: Array<[number, number]>;
}

const NOT_LABELS = new Set(['__name__', 'alertstate', 'grafana_alertstate']);

export function toFirings(answers: HistoryAnswers, window: Window): Firing[] {
  interface Series {
    labels: Record<string, string>;
    events: Array<{ at: number; kind: 'end' | 'start'; since?: number }>;
    onNow: boolean;
  }
  const things = new Map<string, Series>();
  const series = (metric: Record<string, string>): Series => {
    const labels = Object.fromEntries(
      Object.entries(metric)
        .filter(([k]) => !NOT_LABELS.has(k))
        .sort(([a], [b]) => (a < b ? -1 : 1))
    );
    const key = JSON.stringify(labels);
    let s = things.get(key);
    if (!s) {
      things.set(key, (s = { labels, events: [], onNow: false }));
    }
    return s;
  };
  // Grafana's metric is always 1 and does not say since when.
  const since = (value: string) => (Number(value) > 1 ? Number(value) : undefined);

  for (const { metric, values } of answers.onBefore) {
    series(metric).events.push({ at: window.from, kind: 'start', since: since(values[0][1]) });
  }
  for (const { metric, values } of answers.started) {
    series(metric).events.push(...values.map(([at, v]) => ({ at, kind: 'start' as const, since: since(v) })));
  }
  for (const { metric, values } of answers.ended) {
    // It was last seen a step before the minute in which it was gone.
    series(metric).events.push(...values.map(([at]) => ({ at: at - STEP, kind: 'end' as const })));
  }
  for (const { metric } of answers.onNow) {
    series(metric).onNow = true;
  }

  const firings: Firing[] = [];
  for (const [thing, { labels, events, onNow }] of things) {
    events.sort((a, b) => a.at - b.at || (a.kind === 'start' ? -1 : 1));
    const own: Array<Firing & { end: number }> = [];
    let open: (typeof own)[number] | undefined;
    for (const e of events) {
      const last = open ?? own[own.length - 1];
      if (e.kind === 'end') {
        if (open) {
          open.end = Math.max(e.at, open.start);
          open = undefined;
        }
      } else if (last && wentOn(last.end, e, window.holes)) {
        open = last;
      } else {
        const start = unseen(e, window) ? Math.min(e.since!, e.at) : e.at;
        open = { thing, labels, start, end: e.at };
        own.push(open);
      }
    }
    if (open && !onNow) {
      open = undefined; // Its end fell at the very edge of the window.
    }
    for (const f of own) {
      firings.push(f === open ? { thing, labels, start: f.start } : f);
    }
  }
  return firings;
}

/**
 * Whether e began while nobody recorded: before the window, or in a hole. It
 * then began when its condition became true, as near as the history says.
 */
function unseen(e: { at: number; since?: number }, window: Window): boolean {
  return (
    e.since !== undefined &&
    (e.at === window.from || window.holes.some(([, to]) => e.since! < to && Math.abs(e.at - to) <= COVERAGE_STEP))
  );
}

/** Whether what starts at e is the firing last seen at lastSeen, going on after a hole in the history. */
function wentOn(lastSeen: number, e: { at: number; since?: number }, holes: Window['holes']): boolean {
  if (e.since !== undefined) {
    // The evaluator writes its samples up to a minute behind the clock it notes the start with.
    return e.since <= lastSeen + STEP;
  }
  // Only a hole that fills the time between the two: it begins where one stops and ends where the other starts.
  const near = (a: number, b: number) => Math.abs(a - b) <= COVERAGE_STEP;
  return holes.some(([from, to]) => near(from, lastSeen) && near(to, e.at));
}

/** The step the history's holes are looked for with; the Prometheus API returns at most 11,000 points. */
export const COVERAGE_STEP = 5 * MINUTE;

/** covered is every COVERAGE_STEP at which anything was received, in order. */
export function findHoles(covered: number[], from: number, to: number): { holes: Window['holes']; days: number } {
  const holes: Window['holes'] = [];
  let previous = from;
  for (const at of [...covered, to]) {
    if (at - previous > 2 * COVERAGE_STEP) {
      holes.push([previous, at]);
    }
    previous = at;
  }
  return { holes, days: (covered.length * COVERAGE_STEP) / (24 * 60 * MINUTE) };
}
