import {
  Cluster,
  Program,
  readAdvice,
  risksOf,
  spareServers,
  serversTooEarly,
  sparesOf,
  serversMemoryOnly,
} from './advice';
import { Night, NIGHT, night, NIGHTS, RISKY, ROOMY } from './testdata/example';

const read = (nights: Night[]) => readAdvice(night(nights), NIGHT);
const cluster = (n: Night): Cluster => read([n]).clusters[0];
const names = (list: Array<{ program: Program }>) => list.map((x) => x.program.workload);
const MB = 2 ** 20;

describe('readAdvice', () => {
  it('puts a night together, cluster by cluster', () => {
    const { clusters, windowDays } = read(NIGHTS['two-clusters']);
    expect(clusters.map((c) => [c.name, c.programs.length])).toEqual([
      ['production', RISKY.length],
      ['staging', ROOMY.length],
    ]);
    expect(windowDays).toBe(28);
    expect(clusters[0].programs[0]).toMatchObject({ workload: 'search', copies: 3, held: ['killed'] });
  });

  it('leaves out what an earlier night said', () => {
    const old = night([{ programs: [{ name: 'gone', memory: [1, 2, 3, 4, 5] }] }], { at: NIGHT - 86400 });
    const { clusters } = readAdvice([...old, ...night(NIGHTS['nothing-to-fix'])], NIGHT);
    expect(clusters[0].programs.map((p) => p.workload)).toEqual(['gateway']);
  });

  it.each([
    [undefined, undefined, false],
    ['k3s', undefined, true],
    ['m5.xlarge', 'm5.xlarge', false],
  ])('reads the server type %s as %s', (type, shown, nameless) => {
    expect(cluster({ servers: [{ type, have: 1, needed: 1, canGo: 0 }] }).servers[0]).toMatchObject({
      type: shown,
      nameless,
    });
  });
});

describe('risksOf', () => {
  it('puts the stopped first, then those at their limit, then by the memory they miss', () => {
    const risks = risksOf(cluster({ programs: [...ROOMY, ...RISKY].reverse() }).programs);
    expect(risks.map((r) => r.kind)).toEqual(['stopped', 'at-limit', ...Array(5).fill('short')]);
    expect(names(risks).slice(0, 3)).toEqual(['search', 'checkout', 'orders-db']);
  });

  it('does not call a program short that never used more than it reserves', () => {
    expect(risksOf(cluster({ programs: [{ name: 'a', memory: [100, 112, 500, 500, 97] }] }).programs)).toEqual([]);
  });
});

describe('sparesOf', () => {
  it('lists what is reserved and not used, the most first', () => {
    const spares = sparesOf(cluster({ programs: ROOMY }).programs);
    expect(spares.map((s) => [s.program.workload, s.resource])).toEqual([
      ['reports', 'cpu'],
      ['gateway', 'cpu'],
      ['reports', 'memory'],
      ['recommendation', 'memory'],
    ]);
    expect(spares[2].freed).toBe(2 * (2048 - 256) * MB);
  });

  it.each(['few_data', 'changed', 'killed', 'growing'])('says nothing of a program that is held for %s', (reason) => {
    const held = ROOMY.map((p) => ({ ...p, held: [reason] }));
    expect(sparesOf(cluster({ programs: held }).programs)).toEqual([]);
  });

  it('never goes below the most memory a program used', () => {
    const [spare] = sparesOf(cluster({ programs: [{ name: 'a', memory: [1000, 200, 1500, 1500, 610] }] }).programs);
    expect(spare.advised).toBe(624 * MB);
    expect(sparesOf(cluster({ programs: [{ name: 'a', memory: [600, 200, 1500, 1500, 595] }] }).programs)).toEqual([]);
  });

  it('says nothing where the limit would not hold what was used, or the use is not known', () => {
    const programs = [
      { name: 'a', memory: [1000, 200, 500, 500, 610] as [number, number, number, number, number] },
      { name: 'b', memory: [1000, 200] as [number, number] },
    ];
    expect(sparesOf(cluster({ programs }).programs)).toEqual([]);
  });

  it('does not ask to lower the CPU of a program that is short of memory', () => {
    const both = { name: 'a', cpu: [1, 0.1] as [number, number], memory: RISKY[1].memory };
    expect(sparesOf(cluster({ programs: [both] }).programs)).toEqual([]);
  });
});

describe('spareServers', () => {
  const pool = { have: 4, needed: 3, canGo: 1, highest: 31, cpuHighest: 9.6 };
  const go = (over: object) => spareServers(cluster({ servers: [{ ...pool, ...over }] })).length;

  it('takes only what the job stands behind', () => {
    expect(go({})).toBe(1);
    expect(go({ held: ['programs'] })).toBe(0);
    expect(go({ held: ['few_data'] })).toBe(0);
    expect(go({ canGo: 0 })).toBe(0);
    expect(serversTooEarly(cluster({ servers: [{ ...pool, held: ['programs'] }] }))).toHaveLength(1);
  });

  it('checks again that the busiest hour fits with 20% free, and that a spare stays', () => {
    expect(go({ highest: 38 })).toBe(1);
    expect(go({ highest: 39 })).toBe(0);
    expect(go({ have: 2, needed: 1, highest: 2 })).toBe(0);
    expect(go({ cpuHighest: 9.7 })).toBe(0);
  });

  it('calls no server spare where only the memory was checked', () => {
    const only = (over: object) =>
      serversMemoryOnly(cluster({ servers: [{ ...pool, cpuHighest: undefined, ...over }] }));
    expect(go({ cpuHighest: undefined })).toBe(0);
    expect(only({})).toHaveLength(1);
    expect(only({ highest: 39 })).toEqual([]);
    expect(only({ held: ['programs'] })).toEqual([]);
    expect(only({ cpuHighest: 15 })).toEqual([]);
  });
});
