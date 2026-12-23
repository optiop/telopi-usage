import { readAdvice, risksOf, sparesOf } from '../../savings/advice';
import { night, NIGHT, NIGHTS } from '../../savings/testdata/example';
import { riskAdvice } from './words';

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
