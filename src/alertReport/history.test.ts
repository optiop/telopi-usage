import { DAY, HOUR, MINUTE } from './grade';
import { askedFrom, COVERAGE_STEP, findHoles, HistoryAnswers, historyQueries, Sample, toFirings } from './history';

const to = 1_800_000_000;
const from = to - 30 * DAY;
const t = from + 10 * DAY;

const metric = { __name__: 'ALERTS', alertname: 'Down', alertstate: 'firing', pod: 'a' };
const at = (...values: Array<[number, number]>): Sample[] => [
  { metric, values: values.map(([when, v]) => [when, String(v)]) },
];
/** Seen to be gone at these minutes, last seen a minute before. */
const gone = (...minutes: number[]) => at(...minutes.map((m): [number, number] => [m, m - MINUTE]));
const answers = (over: Partial<HistoryAnswers>): HistoryAnswers => ({
  started: [],
  ended: [],
  onBefore: [],
  onNow: [],
  ...over,
});
const firings = (over: Partial<HistoryAnswers>, holes: Array<[number, number]> = []) =>
  toFirings(answers(over), { from, to, asked: from, holes }).map(({ start, end }) => [start, end]);

it('pairs starts and ends', () => {
  expect(
    firings({
      started: at([t, t], [t + HOUR, t + HOUR]),
      ended: gone(t + 5 * MINUTE, t + HOUR + MINUTE),
    })
  ).toEqual([
    [t, t + 4 * MINUTE],
    [t + HOUR, t + HOUR],
  ]);
});

it('keeps the labels, without the state', () => {
  const [f] = toFirings(answers({ started: at([t, t]), onNow: at([to, t]) }), { from, to, asked: from, holes: [] });
  expect(f).toEqual({ labels: { alertname: 'Down', pod: 'a' }, thing: '{"alertname":"Down","pod":"a"}', start: t });
});

it('goes on through a hole when the alert says it began before it', () => {
  const began = t - 2 * MINUTE;
  expect(
    firings({
      started: at([t, began], [t + 2 * DAY, began]),
      ended: gone(t + HOUR, t + 3 * DAY),
    })
  ).toEqual([[t, t + 3 * DAY - MINUTE]]);
});

it('goes on through a known hole when nothing says when it began', () => {
  const events = {
    started: at([t, 1], [t + 2 * DAY, 1]),
    ended: gone(t + HOUR, t + 3 * DAY),
  };
  expect(firings(events, [[t + HOUR - 2 * MINUTE, t + 2 * DAY + 2 * MINUTE]])).toHaveLength(1);
  expect(firings(events)).toHaveLength(2);
});

it('does not join two firings at the end of a hole that began long before them', () => {
  const events = {
    started: at([t, 1], [t + 4 * MINUTE, 1]),
    ended: gone(t + MINUTE, t + 6 * MINUTE),
  };
  expect(firings(events, [[from, t + 3 * MINUTE]])).toHaveLength(2);
});

it('does not join two firings only because a hole lies between them', () => {
  expect(
    firings({ started: at([t, t], [t + 2 * DAY, t + 2 * DAY]), ended: gone(t + HOUR, t + 3 * DAY) }, [
      [t + HOUR, t + 2 * DAY],
    ])
  ).toHaveLength(2);
});

it('knows an alert that was on before the window, all through it, or is on now', () => {
  const since = from - 3 * DAY;
  expect(firings({ onBefore: at([from, since]), ended: gone(from + HOUR) })).toEqual([[since, from + HOUR - MINUTE]]);
  expect(firings({ onBefore: at([from, since]), onNow: at([to, since]) })).toEqual([[since, undefined]]);
  expect(firings({ started: at([t, t]), onNow: at([to, t]) })).toEqual([[t, undefined]]);
});

it('takes the real start of an alert that began in a hole', () => {
  const since = from - 10 * DAY;
  expect(
    firings({ started: at([from + HOUR, since]), ended: gone(from + 2 * HOUR) }, [[from, from + HOUR + MINUTE]])
  ).toEqual([[since, from + 2 * HOUR - MINUTE]]);
  // One that has waited since before a hole that ended long ago fired when it was seen to.
  expect(firings({ started: at([t, t - HOUR]), onNow: at([to, 1]) }, [[from, from + HOUR]])).toEqual([[t, undefined]]);
});

it('uses when it was really last seen, for an evaluator that stopped without a word', () => {
  // Seen until five minutes after its last sample; the condition was true again in between.
  expect(
    firings({
      started: at([t, t], [t + 10 * MINUTE, t + 7 * MINUTE]),
      ended: at([t + 9 * MINUTE, t + 3 * MINUTE], [t + 12 * MINUTE, t + 11 * MINUTE]),
    })
  ).toEqual([
    [t, t + 3 * MINUTE],
    [t + 10 * MINUTE, t + 11 * MINUTE],
  ]);
});

it('says which firings follow a restart of the evaluator', () => {
  const after = (ended: Sample[], next: number) =>
    toFirings(answers({ started: at([t, t], [next, next]), ended }), { from, to, asked: from, holes: [] })[1]
      .afterRestart;
  expect(after(at([t + 9 * MINUTE, t + 3 * MINUTE]), t + 10 * MINUTE)).toBe(true);
  expect(after([], t + 5 * MINUTE)).toBe(true);
  expect(after(gone(t + 9 * MINUTE), t + 10 * MINUTE)).toBeFalsy();
  expect(after(at([t + 9 * MINUTE, t + 3 * MINUTE]), t + HOUR)).toBeFalsy();
});

it('sees a new firing while the old one seems to be on still', () => {
  expect(
    firings({ started: at([t, t], [t + 5 * MINUTE, t + 4 * MINUTE]), ended: at([t + 9 * MINUTE, t + 8 * MINUTE]) })
  ).toEqual([
    [t, t + 4 * MINUTE],
    [t + 5 * MINUTE, t + 8 * MINUTE],
  ]);
  // The condition came back, but not for long enough to fire.
  expect(
    firings({ started: at([t, t], [t + 5 * MINUTE, t + 4 * MINUTE]), ended: at([t + 6 * MINUTE, t + MINUTE]) })
  ).toEqual([[t, t + MINUTE]]);
});

it('does not count twice what started just before it was asked what is on', () => {
  const events = { started: at([t, 1]), onBefore: at([t + MINUTE, 1]), ended: gone(t + HOUR) };
  const window = { from, to, asked: t + MINUTE, holes: [] };
  expect(toFirings(answers(events), window)).toHaveLength(1);
  expect(askedFrom([t, t + COVERAGE_STEP], from)).toBeGreaterThan(t);
  expect(askedFrom([], from)).toBe(from);
});

it('counts a fresh start while its end was missed', () => {
  expect(firings({ started: at([t, t], [t + HOUR, t + HOUR]), ended: gone(t + 2 * HOUR) })).toHaveLength(2);
});

it('leaves out what Grafana records for missing data and errors', () => {
  expect(historyQueries('GRAFANA_ALERTS', 30).started).toContain('grafana_alertstate=~"alerting|recovering"');
  // One firing recovers and alerts again without ending.
  expect(historyQueries('GRAFANA_ALERTS', 30).ended.match(/max without \(grafana_alertstate\)/g)).toHaveLength(2);
  expect(historyQueries('GRAFANA_ALERTS', 30).started).not.toContain('ALERTS_FOR_STATE');
});

it('finds the holes and the days with history', () => {
  const steps = (a: number, b: number) =>
    Array.from({ length: (b - a) / COVERAGE_STEP }, (_, i) => a + i * COVERAGE_STEP);
  const covered = [...steps(from + 5 * DAY, from + 10 * DAY), ...steps(from + 15 * DAY, to)];
  const { holes, days } = findHoles(covered, from, to);
  expect(days).toBe(20);
  expect(holes).toEqual([
    [from, from + 5 * DAY],
    [from + 10 * DAY - COVERAGE_STEP, from + 15 * DAY],
  ]);
  expect(findHoles([], from, to)).toEqual({ holes: [[from, to]], days: 0 });
});
