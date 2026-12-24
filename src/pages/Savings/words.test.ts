import { readAdvice, risksOf, sparesOf } from '../../savings/advice';
import { night, NIGHT, NIGHTS } from '../../savings/testdata/example';
import { riskAdvice, whyRisk } from './words';

type Memory = NonNullable<Parameters<typeof night>[0][number]['programs']>[number]['memory'];

const advise = (memory: Memory, held: string[] = []) => {
  const { clusters } = readAdvice(night([{ programs: [{ name: 'a', held, memory }] }]), NIGHT);
  return risksOf(clusters[0].programs).map(riskAdvice);
};

describe('what to set for a program at risk', () => {
  // [now, advised, limit now, limit advised, highest use], in MB
  it('is never less than it used at its highest', () => {
    expect(advise([100, 230, undefined, undefined, 500])).toEqual([{ reserve: '512 MB', limit: undefined }]);
    expect(advise([100, 230, 510, 640, 500])).toEqual([{ reserve: '512 MB', limit: 'limit 640 MB' }]);
    expect(advise([256, 576, 1024, 1280, 1024], ['killed'])).toEqual([
      { reserve: '1,024 MB', limit: 'limit 1,280 MB' },
    ]);
  });

  it('is never less than it reserves today', () => {
    expect(advise([900, 230, 510, 640, 500])).toEqual([{ reserve: '900 MB', limit: 'limit 900 MB' }]);
  });

  it('has no limit below what to reserve, which Kubernetes refuses', () => {
    expect(advise([100, 230, 505, undefined, 500])).toEqual([{ reserve: '512 MB', limit: 'limit 512 MB' }]);
  });

  it('is nothing while the job gives no advice', () => {
    expect(advise([64, undefined, 128, undefined, 128])).toEqual([{}]);
  });
});

describe('files kept in memory', () => {
  const risks = (memory: Memory, held: string[] = []) => {
    const advice = readAdvice(night([{ programs: [{ name: 'a', held, memory }] }]), NIGHT);
    return risksOf(advice.clusters[0].programs).map((r) => [r.kind, whyRisk(r, advice)]);
  };

  it('do not put a program at its limit', () => {
    expect(risks([512, 512, 512, 512, 490, 300])).toEqual([]);
    expect(risks([512, 512, 512, 640, 500, 470])).toEqual([
      ['at-limit', 'Used up to 470 MB of the 512 MB it may use.'],
    ]);
  });

  it('count, and are named, where the cluster does not say how much they are', () => {
    expect(risks([512, 512, 512, 640, 490])).toEqual([
      ['at-limit', 'Used up to 490 MB of the 512 MB it may use, files kept for speed included.'],
    ]);
  });

  it('change nothing for a program that ran out of memory, or uses more than it reserves', () => {
    expect(risks([512, 512, 512, 640, 490, 300], ['killed'])[0][0]).toBe('stopped');
    expect(risks([256, 500, 512, 512, 490, 300])).toEqual([['short', 'Used up to 490 MB.']]);
  });
});

it.each(Object.keys(NIGHTS))('keeps the promise in both lists: %s', (name) => {
  for (const { programs } of readAdvice(night(NIGHTS[name]), NIGHT).clusters) {
    for (const risk of risksOf(programs)) {
      const { reserve } = riskAdvice(risk);
      if (reserve) {
        expect(Number(reserve.replace(/[^\d]/g, ''))).toBeGreaterThanOrEqual(
          (risk.program.memory.highest ?? 0) / 2 ** 20
        );
      }
    }
    for (const spare of sparesOf(programs).filter((s) => s.resource === 'memory')) {
      expect(spare.advised).toBeGreaterThanOrEqual(spare.program.memory.highest!);
    }
  }
});
