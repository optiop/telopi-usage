import { AlertInput, DataState, DAY, Firing, GRADES, gradeAlert, GradedAlert, Period } from './grade';
import { Arriving, canFire } from './promql';

/** Puts the alert rules, their history and the arriving data together into the report card. */

export interface AlertRule {
  name: string;
  /** Where it is kept: 'grafana', or the data source's UID. */
  source: string;
  folder: string;
  group: string;
  /** Grafana's own rules only. */
  uid?: string;
  /** PromQL; unset when it is something else, such as a question to logs. */
  promql?: string;
  labels: Record<string, string>;
  /** How long it stays on after its condition has ended, in seconds. */
  keepFiringFor: number;
  /** Since when its firings are recorded, in Unix seconds; unset when nothing records them. */
  recordedSince?: number;
  /** What is on now, as the rule's own state says. */
  active: Firing[];
}

export interface ReportRow extends GradedAlert {
  source: string;
  folder: string;
  group: string;
  uid?: string;
}

/**
 * The folder of Telopi's built-in alerts. Everyone gets all of them, so a group
 * there without any data is a product the customer does not use. Any other rule
 * was made by somebody who meant it, and one without data is broken.
 */
export const BUILT_IN_FOLDER = 'telopi';

export function buildReport(rules: AlertRule[], firings: Firing[], arriving: Arriving, period: Period): ReportRow[] {
  const data = rules.map((r) => dataState(r, arriving));

  const groupKey = (r: AlertRule) => JSON.stringify([r.source, r.folder, r.group]);
  const groupsInUse = new Set(
    rules.filter((r, i) => data[i] !== 'missing' || r.folder !== BUILT_IN_FOLDER).map((r) => groupKey(r))
  );

  const history = new Map<AlertRule, Firing[]>();
  for (const f of firings) {
    const rule = ruleOf(f, rules);
    if (rule) {
      const own = history.get(rule) ?? [];
      own.push(withoutKeeping(f, rule));
      history.set(rule, own);
    }
  }

  const rows = rules.map((r, i): ReportRow => {
    const recorded = r.recordedSince !== undefined;
    const ownDays = recorded ? (period.now - r.recordedSince!) / DAY : 0;
    const input: AlertInput = {
      name: r.name,
      firings: recorded ? (history.get(r) ?? []) : r.active,
      data: data[i],
      inUse: groupsInUse.has(groupKey(r)),
      recorded,
    };
    return {
      ...gradeAlert(input, { ...period, historyDays: Math.min(period.historyDays, ownDays) }),
      source: r.source,
      folder: r.folder,
      group: r.group,
      uid: r.uid,
    };
  });
  return rows.sort(
    (a, b) =>
      GRADES.indexOf(a.grade) - GRADES.indexOf(b.grade) ||
      b.evidence.fired - a.evidence.fired ||
      a.name.localeCompare(b.name)
  );
}

function dataState(rule: AlertRule, arriving: Arriving): DataState {
  const can = rule.promql === undefined ? undefined : canFire(rule.promql, arriving);
  return can === undefined ? 'unknown' : can ? 'arrives' : 'missing';
}

/**
 * The rule a firing came from. The history has no rule group, only the alert's
 * name and labels, so of several rules with one name the one with the most
 * fixed labels in common is taken: usually they differ in severity.
 */
function ruleOf(firing: Firing, rules: AlertRule[]): AlertRule | undefined {
  const uid = firing.labels.grafana_rule_uid;
  if (uid) {
    return rules.find((r) => r.uid === uid);
  }
  let best: AlertRule | undefined;
  let bestCount = -1;
  for (const r of rules) {
    if (r.uid || r.recordedSince === undefined || r.name !== firing.labels.alertname) {
      continue;
    }
    const fixed = Object.entries(r.labels).filter(([, v]) => !v.includes('{{'));
    if (fixed.length > bestCount && fixed.every(([k, v]) => (firing.labels[k] ?? '') === v)) {
      best = r;
      bestCount = fixed.length;
    }
  }
  return best;
}

/** An alert told to stay on for a while looks longer, and comes back sooner, than what it reports. */
function withoutKeeping(f: Firing, rule: AlertRule): Firing {
  return f.end === undefined ? f : { ...f, end: Math.max(f.start, f.end - rule.keepFiringFor) };
}
