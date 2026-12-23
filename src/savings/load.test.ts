import { of, throwError } from 'rxjs';
import { NIGHT, night, NIGHTS } from './testdata/example';
import { isLate, loadAdvice, savePrices } from './load';

const mockFetch = jest.fn();
jest.mock('@grafana/runtime', () => ({ getBackendSrv: () => ({ fetch: mockFetch }) }));

const now = (NIGHT + 7 * 3600) * 1000;

function mimir(answers: Record<string, unknown[]>) {
  mockFetch.mockImplementation(({ params }) => {
    const key = Object.keys(answers).find((k) => params.query.includes(k));
    return of({ data: { data: { result: key ? answers[key] : [] } } });
  });
}

beforeEach(() => mockFetch.mockReset());

it('reads the last night only', async () => {
  mimir({
    telopi_advice_window_days: [
      { metric: {}, values: [[NIGHT - 86400, '28'], [NIGHT, '28']] }, // prettier-ignore
    ],
    '{__name__': night(NIGHTS['nothing-to-save']),
  });
  const loaded = await loadAdvice('m', now);
  expect(loaded).toMatchObject({ state: 'advice', advice: { at: NIGHT, clusters: [{ name: 'production' }] } });
  expect(mockFetch.mock.calls[1][0].params.time).toBe(String(NIGHT + 1));
});

it('tells "not worked out yet" from "no Kubernetes"', async () => {
  mimir({ kube_node_status_allocatable: [{ metric: {}, value: [1, '3'] }] });
  expect(await loadAdvice('m', now)).toEqual({ state: 'not-yet' });
  mimir({});
  expect(await loadAdvice('m', now)).toEqual({ state: 'no-kubernetes' });
});

it('says a night is late once the next one should have come', () => {
  const advice = { at: NIGHT, windowDays: 28, leftOut: 0, clusters: [] };
  expect(isLate(advice, now)).toBe(false);
  expect(isLate(advice, now + 24 * 3600 * 1000)).toBe(true);
});

it('saves a price and keeps the others and all other settings', async () => {
  const jsonData = { other: 1, prices: { euros: { a: 1, b: 2, c: 3 } } };
  mockFetch.mockImplementation(() => of({ data: { enabled: true, pinned: false, jsonData } }));
  await savePrices({ a: 5, b: undefined }, 'Tom');
  const [, [post]] = mockFetch.mock.calls;
  expect(post).toMatchObject({
    method: 'POST',
    data: { enabled: true, pinned: false, jsonData: { other: 1, prices: { euros: { a: 5, c: 3 }, changedBy: 'Tom' } } },
  });
  expect(post.data.jsonData.prices.euros).toEqual({ a: 5, c: 3 });
});

it('does not write when the settings could not be read', async () => {
  mockFetch.mockReturnValue(throwError(() => new Error('no')));
  await expect(savePrices({ a: 5 }, 'Tom')).rejects.toThrow('no');
  expect(mockFetch).toHaveBeenCalledTimes(1);
});
