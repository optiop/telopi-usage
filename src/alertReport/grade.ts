/**
 * The alert report card's rules (PLT-335): which grade an alert gets, from how
 * it fired in the last 30 days. The one place these rules live.
 *
 * Imports nothing on purpose, so the rules can be read and tested on their own.
 * Times are Unix seconds.
 */

export const MINUTE = 60;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** A first guess, not an industry standard (plt-335 study). Change them here only. */
export const RULES = {
  windowDays: 30,
  /** On this long at least once: "left on". */
  leftOn: 24 * HOUR,
  /** A warning that comes weeks ahead is on for days by design. */
  leftOnCertificate: 7 * DAY,
  /** Started again within this time of ending: it "came back". */
  cameBackWithin: 30 * MINUTE,
  cameBackTimes: 3,
  cameBackShare: 0.3,
  /** Starts of one alert this close together are one occasion: roughly one message. */
  occasionGap: 5 * MINUTE,
  noisyOccasions: 10,
  /** One bad afternoon does not condemn an alert. */
  differentDays: 3,
  shortFiring: 10 * MINUTE,
  /** One program behind this share of the firings is named. */
  culpritShare: 0.8,
  culpritFirings: 5,
  enoughHistoryDays: 14,
} as const;

/** In the order they win: an alert gets the first that fits. */
export const GRADES = [
  'cannot-fire',
  'left-on',
  'on-and-off',
  'too-noisy',
  'healthy',
  'no-history',
  'not-in-use',
  'too-early',
  'quiet',
] as const;

export type Grade = (typeof GRADES)[number];

/** One time an alert was on, for one thing (a pod, a website, a server). */
export interface Firing {
  /** The same for each firing of the same thing: its labels, in a fixed order. */
  thing: string;
  labels: Record<string, string>;
  start: number;
  /** Unset while it is still on. */
  end?: number;
}

/**
 * Whether what the alert looks at arrives: 'missing' when something it cannot
 * do without does not, 'unknown' when that cannot be told (an alert on logs).
 */
export type DataState = 'arrives' | 'missing' | 'unknown';

export interface AlertInput {
  name: string;
  firings: Firing[];
  data: DataState;
  /** False when the product it watches sends nothing at all, so that nobody expects it to fire. */
  inUse: boolean;
  /** True when it is on without any data: a sign of life, meant never to stop. */
  alwaysOn?: boolean;
  /** False when nothing records when this alert fires; its firings are then only what is on now. */
  recorded: boolean;
}

export interface Evidence {
  /** Times it fired, each thing counted. */
  fired: number;
  /** The same with starts close together counted once. */
  occasions: number;
  /** Different days (UTC) with an occasion; the window touches one more than it is long. */
  days: number;
  cameBack: number;
  /** Over within RULES.shortFiring. */
  short: number;
  longestSeconds: number;
  onNow: boolean;
  /** The one program behind most firings, if there is one. */
  culprit?: { label: string; value: string; firings: number };
}

export interface GradedAlert {
  name: string;
  grade: Grade;
  evidence: Evidence;
}

export interface Period {
  /** The end of the window: now. */
  now: number;
  /** Days within the window for which the history says anything, holes left out. */
  historyDays: number;
}

export function gradeAlert(alert: AlertInput, period: Period): GradedAlert {
  const evidence = weigh(alert.firings, period.now);
  return { name: alert.name, grade: pick(alert, evidence, period), evidence };
}

function pick(alert: AlertInput, e: Evidence, period: Period): Grade {
  if (e.fired === 0 && alert.data === 'missing') {
    return alert.inUse ? 'cannot-fire' : 'not-in-use';
  }
  if (!alert.alwaysOn && e.longestSeconds >= leftOnAfter(alert.name)) {
    return 'left-on';
  }
  if (!alert.recorded) {
    return 'no-history';
  }
  if (
    e.cameBack >= RULES.cameBackTimes &&
    e.cameBack >= RULES.cameBackShare * e.fired &&
    e.days >= RULES.differentDays
  ) {
    return 'on-and-off';
  }
  if (e.occasions >= RULES.noisyOccasions && e.days >= RULES.differentDays) {
    return 'too-noisy';
  }
  // A day may be missing: a Grafana that keeps 14 days never gets back the hours of a gap, and would wait for ever.
  if (period.historyDays < RULES.enoughHistoryDays - 1) {
    return 'too-early';
  }
  return e.fired > 0 ? 'healthy' : 'quiet';
}

function leftOnAfter(name: string): number {
  return /certificate|cert.*expir/i.test(name) ? RULES.leftOnCertificate : RULES.leftOn;
}

function weigh(firings: Firing[], now: number): Evidence {
  const sorted = [...firings].sort((a, b) => a.start - b.start);
  const days = new Set<number>();
  const lastEnd = new Map<string, number>();
  let occasions = 0;
  let cameBack = 0;
  let short = 0;
  let longestSeconds = 0;
  let occasionStart = -Infinity;

  for (const f of sorted) {
    // From the occasion's first start, or an alert that never stops starting would be one occasion.
    if (f.start - occasionStart > RULES.occasionGap) {
      occasionStart = f.start;
      occasions++;
      days.add(Math.floor(f.start / DAY));
    }

    const before = lastEnd.get(f.thing);
    if (before !== undefined && f.start - before < RULES.cameBackWithin) {
      cameBack++;
    }
    lastEnd.set(f.thing, f.end ?? now);

    const seconds = Math.max(0, (f.end ?? now) - f.start);
    longestSeconds = Math.max(longestSeconds, seconds);
    if (f.end !== undefined && seconds < RULES.shortFiring) {
      short++;
    }
  }

  return {
    fired: sorted.length,
    occasions,
    days: Math.min(days.size, RULES.windowDays),
    cameBack,
    short,
    longestSeconds,
    onNow: sorted.some((f) => f.end === undefined),
    culprit: findCulprit(sorted),
  };
}

/** What a firing can be blamed on, the most telling first. */
const CULPRIT_LABELS = ['container', 'service', 'service_name', 'deployment', 'job_name', 'instance'];

function findCulprit(firings: Firing[]): Evidence['culprit'] {
  if (firings.length < RULES.culpritFirings) {
    return undefined;
  }
  for (const label of CULPRIT_LABELS) {
    const counts = new Map<string, number>();
    for (const f of firings) {
      const value = f.labels[label];
      if (value) {
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
    }
    for (const [value, count] of counts) {
      if (count >= RULES.culpritShare * firings.length) {
        return { label, value, firings: count };
      }
    }
  }
  return undefined;
}
