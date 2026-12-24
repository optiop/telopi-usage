import { AlertInput, DAY, Firing, gradeAlert, HOUR, MINUTE } from './grade';

const now = 1_800_000_000;
const full = { now, historyDays: 30 };
const monday = Math.floor(now / DAY) * DAY - 20 * DAY + 9 * HOUR;

function firing(start: number, seconds: number, thing = 'a', labels = {}): Firing {
  return { thing, labels, start, end: start + seconds };
}

function alert(over: Partial<AlertInput>): AlertInput {
  return { name: 'SomethingWrong', firings: [], data: 'arrives', inUse: true, recorded: true, ...over };
}

const grade = (over: Partial<AlertInput>, period = full) => gradeAlert(alert(over), period).grade;

/** n firings a day of `seconds`, `gap` apart, on `days` days. */
function daily(days: number, n: number, seconds: number, gap: number, things = 1): Firing[] {
  return Array.from({ length: days }, (_, d) =>
    Array.from({ length: n }, (_, i) => firing(monday + d * DAY + i * (seconds + gap), seconds, `t${i % things}`))
  ).flat();
}

describe('an alert that never fired', () => {
  it('is quiet when its data arrives, or when that cannot be told', () => {
    expect(grade({})).toBe('quiet');
    expect(grade({ data: 'unknown' })).toBe('quiet');
  });
  it('cannot fire when its data is missing, unless the product is not in use', () => {
    expect(grade({ data: 'missing' })).toBe('cannot-fire');
    expect(grade({ data: 'missing', inUse: false })).toBe('not-in-use');
  });
  it('is too early to judge with less than 14 days of history, of which one may be missing', () => {
    expect(grade({}, { now, historyDays: 12.9 })).toBe('too-early');
    expect(grade({}, { now, historyDays: 13 })).toBe('quiet');
    expect(grade({ data: 'missing' }, { now, historyDays: 2 })).toBe('cannot-fire');
  });
  it('says so when nothing records it', () => {
    expect(grade({ recorded: false })).toBe('no-history');
  });
});

describe('left on', () => {
  it('begins at 24 hours', () => {
    expect(grade({ firings: [firing(monday, 24 * HOUR)] })).toBe('left-on');
    expect(grade({ firings: [firing(monday, 24 * HOUR - MINUTE)] })).toBe('healthy');
  });
  it('counts an alert that is still on until now', () => {
    const { grade: g, evidence } = gradeAlert(
      alert({ firings: [{ thing: 'a', labels: {}, start: now - 25 * HOUR }] }),
      full
    );
    expect(g).toBe('left-on');
    expect(evidence).toMatchObject({ onNow: true, longestSeconds: 25 * HOUR, short: 0 });
  });
  it('gives certificates 7 days', () => {
    const name = 'CertificateExpiresSoon';
    expect(grade({ name, firings: [firing(monday, 6 * DAY)] })).toBe('healthy');
    expect(grade({ name, firings: [firing(monday, 7 * DAY)] })).toBe('left-on');
  });
  it('is seen on what is on now even when no history is kept', () => {
    expect(grade({ recorded: false, firings: [{ thing: 'a', labels: {}, start: now - 2 * DAY }] })).toBe('left-on');
  });
  it('wins over the other problems, also early', () => {
    const firings = [...daily(5, 6, 5 * MINUTE, 10 * MINUTE), firing(monday + 10 * DAY, DAY)];
    expect(grade({ firings }, { now, historyDays: 3 })).toBe('left-on');
  });
});

describe('on and off', () => {
  it('needs three returns within 30 minutes, on three days', () => {
    expect(grade({ firings: daily(3, 2, 5 * MINUTE, 29 * MINUTE) })).toBe('on-and-off');
    expect(grade({ firings: daily(3, 2, 5 * MINUTE, 30 * MINUTE) })).toBe('healthy');
    expect(grade({ firings: daily(2, 4, 5 * MINUTE, 10 * MINUTE) })).toBe('healthy');
  });
  it('needs them to be 30% of its firings', () => {
    const once = (n: number) => Array.from({ length: n }, (_, i) => firing(monday + (4 + i) * DAY, MINUTE));
    expect(grade({ firings: [...daily(3, 2, MINUTE, 10 * MINUTE), ...once(4)] })).toBe('on-and-off');
    expect(grade({ firings: [...daily(3, 2, MINUTE, 10 * MINUTE), ...once(5)] })).toBe('too-noisy');
  });
  it('is about one thing coming back, not another one following', () => {
    expect(grade({ firings: daily(3, 2, 5 * MINUTE, 10 * MINUTE, 2) })).toBe('healthy');
  });
});

describe('too noisy', () => {
  it('needs ten occasions on three days', () => {
    expect(grade({ firings: daily(5, 2, MINUTE, 3 * HOUR) })).toBe('too-noisy');
    expect(grade({ firings: daily(3, 3, MINUTE, 3 * HOUR) })).toBe('healthy');
    expect(grade({ firings: daily(2, 6, MINUTE, HOUR) })).toBe('healthy');
  });
  it('counts things that start together as one occasion', () => {
    const together = Array.from({ length: 3 }, (_, d) =>
      Array.from({ length: 10 }, (_, i) => firing(monday + d * DAY + i * 20, HOUR, `server-${i}`))
    ).flat();
    const { grade: g, evidence } = gradeAlert(alert({ firings: together }), full);
    expect(g).toBe('healthy');
    expect(evidence).toMatchObject({ fired: 30, occasions: 3, days: 3 });
  });
});

it('sees an alert that never stops starting', () => {
  const firings = Array.from({ length: 2880 }, (_, i) => firing(monday + i * 5 * MINUTE, 3 * MINUTE, `pod-${i % 40}`));
  const { grade: g, evidence } = gradeAlert(alert({ firings }), full);
  expect(g).toBe('too-noisy');
  expect(evidence).toMatchObject({ occasions: 1440, days: 11 });
});

describe('the culprit', () => {
  const from = (container: string, n: number) =>
    Array.from({ length: n }, (_, i) => firing(monday + i * HOUR, MINUTE, container, { container, instance: 'x' }));
  it('is named from 80% of at least five firings', () => {
    const { evidence } = gradeAlert(alert({ firings: [...from('collector', 4), ...from('shop', 1)] }), full);
    expect(evidence.culprit).toEqual({ label: 'container', value: 'collector', firings: 4 });
    expect(gradeAlert(alert({ firings: from('collector', 4) }), full).evidence.culprit).toBeUndefined();
  });
});
