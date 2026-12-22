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

/** Longer than this without a sample, and an alert was not evaluated, or was off. */
const UNSEEN = 90;
const AND = 'and ignoring (alertstate)';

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
  /** On when the history begins (askedFrom), and on now. */
  onBefore: Sample[];
  onNow: Sample[];
}

/** started and ended cover the days before the moment they are asked for. */
export function historyQueries(metric: HistoryMetric, days: number): Record<keyof HistoryAnswers, string> {
  const own = metric === 'ALERTS';
  // Grafana also records "no data" and "error" as firing; those are not the alert's own condition.
  // "alerting" and "recovering" are one firing, so the label that tells them apart goes.
  const merge = (q: string) => (own ? q : `max without (grafana_alertstate) (${q})`);
  const selector = own
    ? 'ALERTS{alertstate="firing"}'
    : 'GRAFANA_ALERTS{alertstate="firing",grafana_alertstate=~"alerting|recovering"}';
  const firing = merge(selector);
  const range = `[${days}d:${STEP}s]`;
  const earlier = `offset ${STEP}s`;
  // ALERTS_FOR_STATE's value tells a firing that went on through a hole in the history from a new one.
  const since = (on: string) => (own ? `ALERTS_FOR_STATE ${AND} (${on})` : on);
  const appeared = since(`${firing} unless ${merge(`${selector} ${earlier}`)}`);
  // When the evaluator restarts, nothing marks the end, and the old firing is seen for five more minutes. One that
  // starts within them shows only in this: its condition became true after the old one was really last seen.
  const seenBefore = `timestamp(${selector} ${earlier})`;
  const changed = since(`(ALERTS_FOR_STATE - ignoring (alertstate) ${seenBefore}) > ${UNSEEN} ${AND} ${firing}`);
  return {
    started: `(${own ? `(${appeared}) or (${changed})` : appeared})${range}`,
    // For the same reason: when it was really last seen, not the minute in which it was gone.
    ended: `(${merge(`timestamp(${selector} ${earlier})`)} unless ${firing})${range}`,
    onBefore: since(firing),
    onNow: since(firing),
  };
}

export interface RecordedFiring extends Firing {
  /** Set when nothing marked the end of the one before it: seconds since that was last seen. */
  unmarkedGap?: number;
}

export interface Window {
  from: number;
  to: number;
  /** The moment onBefore was asked for; see askedFrom. */
  asked: number;
  /** Stretches [from, to] in which nothing was recorded. */
  holes: Array<[number, number]>;
}

const NOT_LABELS = new Set(['__name__', 'alertstate', 'grafana_alertstate']);

export function toFirings(answers: HistoryAnswers, window: Window): RecordedFiring[] {
  interface Series {
    labels: Record<string, string>;
    events: Array<{ at: number; kind: 'end' | 'start'; since?: number; lastSeen?: number }>;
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
    series(metric).events.push({ at: window.asked, kind: 'start', since: since(values[0][1]) });
  }
  for (const { metric, values } of answers.started) {
    series(metric).events.push(...values.map(([at, v]) => ({ at, kind: 'start' as const, since: since(v) })));
  }
  for (const { metric, values } of answers.ended) {
    series(metric).events.push(...values.map(([at, v]) => ({ at, kind: 'end' as const, lastSeen: Number(v) })));
  }
  for (const { metric } of answers.onNow) {
    series(metric).onNow = true;
  }

  const firings: RecordedFiring[] = [];
  for (const [thing, { labels, events, onNow }] of things) {
    events.sort((a, b) => a.at - b.at || (a.kind === 'start' ? -1 : 1));
    const own: Array<RecordedFiring & { end: number; lastSeen: number; marked?: boolean }> = [];
    let open: (typeof own)[number] | undefined;
    for (const e of events) {
      const last = own[own.length - 1];
      if (e.kind === 'end') {
        const lastSeen = e.lastSeen!;
        if (open && own.length > 1 && lastSeen <= open.start - STEP) {
          // Not on once since it seemed to start: its condition came back, but not for long enough.
          own.pop();
          close(own[own.length - 1], lastSeen);
        } else if (open) {
          close(open, lastSeen);
          open.marked = e.at - lastSeen < LOOKBACK;
        }
        open = undefined;
      } else if (last && ((open && e.since === undefined) || wentOn(last.lastSeen, e, window.holes))) {
        open = last;
      } else {
        if (open) {
          // Its end was missed. It was over when the condition became true anew.
          close(open, Math.min(e.at - STEP, e.since ?? e.at));
        }
        const start = unseen(e, window) ? Math.min(e.since!, e.at) : e.at;
        const unmarkedGap = last && !last.marked ? e.at - last.lastSeen : undefined;
        open = { thing, labels, start, end: e.at, lastSeen: e.at, unmarkedGap };
        own.push(open);
      }
    }
    if (open && !onNow) {
      open = undefined; // Its end fell at the very edge of the window.
    }
    for (const f of own) {
      const { start, end, unmarkedGap } = f;
      firings.push({
        thing,
        labels,
        start,
        ...(f === open ? {} : { end }),
        ...(unmarkedGap === undefined ? {} : { unmarkedGap }),
      });
    }
  }
  return firings;
}

/** How long Prometheus shows a series whose end nobody marked. */
const LOOKBACK = 5 * MINUTE;

/** Starts are seen up to a step late, so ends are rounded the same way: a firing's length is what counts. */
function close(f: { start: number; end: number; lastSeen: number }, lastSeen: number) {
  f.lastSeen = lastSeen;
  f.end = Math.max(f.start, Math.ceil(lastSeen / STEP) * STEP);
}

/**
 * Whether e began while nobody recorded: before the window, or in a hole. It
 * then began when its condition became true, as near as the history says.
 */
function unseen(e: { at: number; since?: number }, window: Window): boolean {
  return (
    e.since !== undefined &&
    (e.at === window.asked || window.holes.some(([, to]) => e.since! < to && Math.abs(e.at - to) <= COVERAGE_STEP))
  );
}

/** Whether what starts at e is the firing last seen at lastSeen, going on after a hole in the history. */
function wentOn(lastSeen: number, e: { at: number; since?: number }, holes: Window['holes']): boolean {
  if (e.since !== undefined) {
    // The evaluator writes its samples up to a minute behind the clock it notes the start with.
    return e.since <= lastSeen + STEP + 1;
  }
  // Only a hole that fills the time between the two: it begins where one stops and ends where the other starts.
  const near = (a: number, b: number) => Math.abs(a - b) <= COVERAGE_STEP;
  return holes.some(([from, to]) => near(from, lastSeen) && near(to, e.at));
}

/** The step the history's holes are looked for with; the Prometheus API returns at most 11,000 points. */
export const COVERAGE_STEP = 5 * MINUTE;

/**
 * When to ask what was on already: a little after the first moment with data. A
 * data source that keeps just the 30 days has no answer for their first minutes.
 */
export function askedFrom(covered: number[], from: number): number {
  return covered.length ? covered[0] + 2 * COVERAGE_STEP : from;
}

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
