import { DAY, GRADES, HOUR, MINUTE } from '../../alertReport/grade';
import { ReportRow } from '../../alertReport/report';
import { facts, FOLDED, howLong, NEED_A_LOOK, reason, ruleUrl, WORDS } from './words';

function row(over: Partial<ReportRow> = {}, evidence: Partial<ReportRow['evidence']> = {}): ReportRow {
  return {
    name: 'DiskFull',
    grade: 'healthy',
    source: 'metrics',
    folder: 'mine',
    group: 'g',
    alwaysOn: false,
    data: 'arrives',
    onLogs: false,
    historyDays: 30,
    every: 60,
    evidence: {
      fired: 0,
      occasions: 0,
      days: 0,
      cameBack: 0,
      short: 0,
      longestSeconds: 0,
      onNow: false,
      ...evidence,
    },
    ...over,
  };
}

const alloy = { label: 'container', value: 'alloy', firings: 37 };

it.each([
  [59, 'under a minute'],
  [18 * MINUTE, '18 min'],
  [HOUR, '1 hour'],
  [25 * HOUR, '25 hours'],
  [2 * DAY, '2 days'],
  [9.3 * DAY, '9 days'],
])('%s seconds: %s', (seconds, words) => {
  expect(howLong(seconds)).toBe(words);
});

it.each<[string, ReportRow]>([
  ['It never receives the data it needs, so it cannot warn you.', row({ grade: 'cannot-fire' })],
  ['On for 25 hours without a break.', row({ grade: 'left-on' }, { fired: 1, longestSeconds: 25 * HOUR })],
  [
    'On for 3 days without a break. It is on now.',
    row({ grade: 'left-on' }, { fired: 1, longestSeconds: 3 * DAY, onNow: true }),
  ],
  [
    '17 of 42 times it came back within half an hour. 37 of 42 from alloy.',
    row({ grade: 'on-and-off' }, { fired: 42, cameBack: 17, culprit: alloy }),
  ],
  ['Fired 18 times on 3 days.', row({ grade: 'too-noisy' }, { fired: 18, days: 3 })],
  ['Fired 37 times on 5 days, always from alloy.', row({ grade: 'too-noisy' }, { fired: 37, days: 5, culprit: alloy })],
  ['Fired once, for 3 hours.', row({}, { fired: 1, days: 1, longestSeconds: 3 * HOUR })],
  ['It is on all the time, and it is meant to be.', row({ alwaysOn: true }, { fired: 1, onNow: true })],
  ['It did not fire.', row({ grade: 'quiet' })],
  ['It did not fire. We cannot check whether its data arrives.', row({ grade: 'quiet', data: 'unknown' })],
  ['Looks at logs.', row({ grade: 'no-history', onLogs: true })],
  ['Made in Grafana. It is on now.', row({ grade: 'no-history', uid: 'u' }, { onNow: true })],
  ['Checked by another program.', row({ grade: 'no-history' })],
])('says: %s', (words, r) => {
  expect(reason(r)).toBe(words);
});

it('shows the numbers behind a grade', () => {
  const evidence = { fired: 42, days: 8, cameBack: 17, short: 36, longestSeconds: 18 * MINUTE, culprit: alloy };
  expect(facts(row({ grade: 'on-and-off' }, evidence))).toEqual([
    ['Fired', '42 times'],
    ['On', '8 days'],
    ['Came back within 30 min', '17 times'],
    ['Over within 10 min', '36 times'],
    ['Longest', '18 min'],
    ['Mostly from', 'alloy, 37 of 42'],
  ]);
  expect(facts(row({ grade: 'cannot-fire' }))).toEqual([
    ['Fired', 'Never'],
    ['Data it needs', 'None in 30 days'],
    ['Checked', 'Every minute'],
  ]);
  expect(facts(row({ grade: 'no-history', every: 300 }))).toEqual([['Checked', 'Every 5 min']]);
});

it('does not speak of 30 days when there are fewer', () => {
  const missing = (historyDays: number) => facts(row({ grade: 'cannot-fire', historyDays }))[1][1];
  expect([missing(30), missing(4)]).toEqual(['None in 30 days', 'None so far']);
});

it('links to the rule in the same Grafana', () => {
  expect(ruleUrl(row({ uid: 'a/b' }), 'Grafana')).toBe('/alerting/grafana/a%2Fb/view');
  expect(ruleUrl(row({ name: 'Disk full?' }), 'My metrics')).toBe('/alerting/My%20metrics/Disk%20full%3F/find');
});

it('has words and a place for every grade', () => {
  expect([...NEED_A_LOOK, ...FOLDED].sort()).toEqual([...GRADES].sort());
  expect(Object.values(WORDS).every((w) => w.name && w.means)).toBe(true);
});
