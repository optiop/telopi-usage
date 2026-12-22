import { DAY, Grade, HOUR, MINUTE, RULES } from '../../alertReport/grade';
import { ReportRow } from '../../alertReport/report';

/** Everything the alert report says about an alert, in plain words (PLT-331). Design: PLT-335 in Figma. */

export const NEED_A_LOOK: readonly Grade[] = ['cannot-fire', 'left-on', 'on-and-off', 'too-noisy'];

export const WORDS: Record<Grade, { name: string; means: string; group?: string }> = {
  'cannot-fire': { name: 'Cannot fire', means: 'It never received the data it needs.' },
  'left-on': { name: 'Left on', means: 'On for 24 hours or longer. For alerts about certificates: 7 days.' },
  'on-and-off': { name: 'On and off', means: 'It keeps coming back within half an hour.' },
  'too-noisy': { name: 'Too noisy', means: 'Fired on 10 or more occasions, on at least 3 days.' },
  healthy: { name: 'Healthy', means: 'Fired, and none of the above.', group: 'Fired when it should, no pattern.' },
  quiet: {
    name: 'Quiet',
    means: 'It did not fire, and we saw nothing wrong with it.',
    group: 'Did not fire, nothing to report.',
  },
  'not-in-use': {
    name: 'Not in use',
    means: 'Nothing sends the data it watches.',
    group: 'Nothing here sends the data they watch.',
  },
  'too-early': {
    name: 'Too early to say',
    means: 'Less than 14 days of history.',
    group: 'Less than 14 days of history.',
  },
  'no-history': {
    name: 'No grade',
    means: 'Nothing records when it fires.',
    group: 'Nothing records when they fire.',
  },
};

/** Where alerts without a grade come from, and what gives them one. The settings are for whoever runs the Grafana. */
export const KEPT = {
  logs: {
    line: 'Looks at logs.',
    title: 'For alerts on logs',
    todo: 'In Loki, let the alert rules write to your Prometheus or Mimir.',
    setting: 'ruler.remote_write',
  },
  grafana: {
    line: 'Made in Grafana.',
    title: 'For alerts made in Grafana',
    todo: 'In Grafana’s settings, keep the alert history in your Prometheus or Mimir.',
    setting: '[unified_alerting.state_history]',
  },
  elsewhere: {
    line: 'Checked by another program.',
    title: 'For alerts checked by another program',
    todo: 'Let that program write its alerts to your Prometheus or Mimir.',
    setting: 'remote_write',
  },
};

export const keptAs = (row: ReportRow): keyof typeof KEPT => (row.uid ? 'grafana' : row.onLogs ? 'logs' : 'elsewhere');

/** The order of the folded groups, and of the words. */
export const FOLDED: readonly Grade[] = ['healthy', 'quiet', 'not-in-use', 'too-early', 'no-history'];

const count = (n: number, one: string) => `${n.toLocaleString('en')} ${one}${n === 1 ? '' : 's'}`;

export const times = (n: number) => (n === 0 ? 'Never' : n === 1 ? 'Once' : count(n, 'time'));

export function howLong(seconds: number): string {
  if (seconds < MINUTE) {
    return 'under a minute';
  }
  if (seconds < HOUR) {
    return `${Math.floor(seconds / MINUTE)} min`;
  }
  return seconds < 2 * DAY ? count(Math.floor(seconds / HOUR), 'hour') : count(Math.floor(seconds / DAY), 'day');
}

function howOften(seconds: number): string {
  if (seconds === MINUTE) {
    return 'Every minute';
  }
  return seconds % MINUTE === 0 ? `Every ${seconds / MINUTE} min` : `Every ${count(seconds, 'second')}`;
}

/** Whose fault it mostly is: "always from checkout", "37 of 42 from alloy". */
function mostlyFrom({ evidence: { culprit, fired } }: ReportRow): string | undefined {
  if (!culprit) {
    return undefined;
  }
  return culprit.firings === fired
    ? `always from ${culprit.value}`
    : `${culprit.firings} of ${fired} from ${culprit.value}`;
}

/** One sentence: why it has its grade. */
export function reason(row: ReportRow): string {
  const { fired, days, cameBack, longestSeconds, onNow } = row.evidence;
  const from = mostlyFrom(row);
  const plainly =
    fired === 1 ? `Fired once, for ${howLong(longestSeconds)}.` : `Fired ${times(fired)} on ${count(days, 'day')}.`;
  switch (row.grade) {
    case 'cannot-fire':
      return 'It never receives the data it needs, so it cannot warn you.';
    case 'left-on':
      return `On for ${howLong(longestSeconds)} without a break.${onNow ? ' It is on now.' : ''}`;
    case 'on-and-off':
      return `${cameBack} of ${fired} times it came back within half an hour.${from ? ` ${sentence(from)}` : ''}`;
    case 'too-noisy':
      return from ? `${plainly.slice(0, -1)}, ${from}.` : plainly;
    case 'healthy':
      return row.alwaysOn && onNow ? 'It is on all the time, and it is meant to be.' : plainly;
    case 'quiet':
      return row.data === 'arrives' ? 'It did not fire.' : 'It did not fire. We cannot check whether its data arrives.';
    case 'not-in-use':
      return 'Nothing here sends the data it watches.';
    case 'too-early':
      return fired === 0 ? 'It did not fire so far.' : plainly;
    case 'no-history':
      return `${KEPT[keptAs(row)].line}${onNow ? ' It is on now.' : ''}`;
  }
}

const sentence = (s: string) => `${s[0].toUpperCase()}${s.slice(1)}.`;

/** The numbers behind the grade. */
export function facts(row: ReportRow): Array<[string, string]> {
  const { fired, days, cameBack, short, longestSeconds, culprit } = row.evidence;
  const checked: Array<[string, string]> = row.every ? [['Checked', howOften(row.every)]] : [];
  if (row.grade === 'no-history') {
    return checked;
  }
  if (fired === 0) {
    const missing = row.grade === 'cannot-fire' || row.grade === 'not-in-use';
    return [
      ['Fired', 'Never'],
      ...(missing
        ? [
            [
              'Data it needs',
              row.historyDays < RULES.windowDays - 1 ? 'None so far' : `None in ${RULES.windowDays} days`,
            ] as [string, string],
          ]
        : []),
      ...checked,
    ];
  }
  return [
    ['Fired', times(fired)],
    ['On', count(days, 'day')],
    ['Came back within 30 min', times(cameBack)],
    ['Over within 10 min', times(short)],
    ['Longest', sentence(howLong(longestSeconds)).slice(0, -1)],
    ...(culprit ? [['Mostly from', `${culprit.value}, ${culprit.firings} of ${fired}`] as [string, string]] : []),
  ];
}

/** Where Grafana shows the rule. sourceName is the data source's name, for a rule Grafana does not keep itself. */
export function ruleUrl(row: ReportRow, sourceName: string): string {
  return row.uid
    ? `/alerting/grafana/${encodeURIComponent(row.uid)}/view`
    : `/alerting/${encodeURIComponent(sourceName)}/${encodeURIComponent(row.name)}/find`;
}
