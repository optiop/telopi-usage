import { canFire, isAlwaysOn } from './promql';

const arriving = {
  names: new Set(['up', 'cpu', 'memory', 'kube_pod_status_phase', 'process_start_time_seconds']),
  jobs: new Set(['node', 'shop/web']),
};

describe('canFire', () => {
  it.each([
    ['cpu > 90', true],
    ['gone > 90', false],
    ['100 * (1 - cpu / memory) > 90', true],
    ['100 * (1 - cpu / gone) > 90', false],
    ['histogram_quantile(0.95, sum by (le) (rate(gone[5m]))) > 2', false],
    // By name only: this series exists only while a pod waits.
    ['kube_pod_status_phase{phase="Pending"} > 0', true],
    ['kube_pod_status_phase * on (pod) group_left () max by (pod) (kube_pod_owner{owner_kind!="Job"}) > 0', false],
    // Any of several, all of several, all but what is taken away.
    ['gone == 0 or cpu == 0', true],
    ['gone == 0 or lost == 0', false],
    ['cpu > 1 and gone > 1', false],
    ['max_over_time(cpu[1h]) unless on (instance) gone', true],
    ['gone unless cpu', false],
    ['# why\n# and who\ncpu > 1 and gone > 1', false],
    ['cpu > 1 # and gone\n', true],
    // Fires because something is missing.
    ['absent(gone)', true],
    ['absent_over_time(gone[5m])', true],
    ['vector(1)', true],
    // Whose `up` it is.
    ['up{job="node"} == 0', true],
    ['up{job="mysql"} == 0', false],
    ['up{job=~"mysql|node"} == 0', true],
    ['up{job=~"nod"} == 0', false],
    ['up{job!="mysql"} == 0', true],
    ['up{job=~".+/web"} == 0', true],
    ['up{job=~"(?i)NODE"} == 0', true],
    ['process_start_time_seconds{job="nodejs"} > 0', false],
    // Names written as a label.
    ['{__name__="cpu"} > 1', true],
    ['{__name__="gone"} > 1', false],
    ['{__name__=~"gone.*"} > 1', true],
  ])('%s: %s', (expr, expected) => {
    expect(canFire(expr, arriving)).toBe(expected);
  });

  it.each(['', 'cpu >', 'sum(rate({app="shop"} |= "error" [5m])) > 5'])('does not judge %j', (expr) => {
    expect(canFire(expr, arriving)).toBeUndefined();
  });
});

it('knows an alert that is meant to be on all the time', () => {
  expect(isAlwaysOn('vector(1)')).toBe(true);
  expect(isAlwaysOn('vector(1) unless on () (failed > 0)')).toBe(true);
  expect(isAlwaysOn('up == 0')).toBe(false);
  expect(isAlwaysOn('absent(up)')).toBe(false);
});
