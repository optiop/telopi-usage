import { readAdvice } from './advice';
import { parsePrice, priceLines, savingOf, toPrices } from './prices';
import { Night, NIGHT, night, NIGHTS } from './testdata/example';

const cluster = (n: Night) => readAdvice(night([n]), NIGHT).clusters[0];
const [goes] = NIGHTS['a-server-can-go'];
const SERVER = 'server/m5.xlarge/eu-central-1';

it.each([
  ['140', 140],
  [' 35.99 ', 35.99],
  ['0,09', 0.09],
  ['', undefined],
  ['abc', NaN],
  ['-3', NaN],
  ['0', NaN],
  ['0,044', 0.044],
  ['1,400', NaN],
  ['1.400', NaN],
  ['1e3', NaN],
  ['€140', NaN],
])('reads %p as %p', (typed, price) => {
  expect(parsePrice(typed)).toBe(price);
});

it('asks for the prices of what looks spare, once each', () => {
  expect(priceLines(cluster(goes)).map((l) => [l.key, l.amount])).toEqual([
    [SERVER, 1],
    ['storage/gp3', 150],
  ]);
  expect(priceLines(cluster(NIGHTS['nothing-to-save'][0]))).toEqual([]);
});

it('multiplies with the typed prices, and says what has none', () => {
  expect(savingOf(cluster(goes), { euros: {} })).toMatchObject({ servers: 1, volumes: 2, priced: false, unpriced: 3 });
  expect(savingOf(cluster(goes), { euros: { [SERVER]: 140, 'storage/gp3': 0.09 } })).toMatchObject({
    serverEuros: 140,
    volumeEuros: 13.5,
    priced: true,
    unpriced: 0,
  });
});

it('gives a server whose type is not known no price and asks for none', () => {
  const c = cluster(NIGHTS['type-not-known'][0]);
  expect(priceLines(c)).toEqual([]);
  expect(savingOf(c, { euros: { 'server//': 99 } })).toMatchObject({ servers: 1, untyped: 1, priced: false });
});

it('takes no money from a server that is held', () => {
  const c = cluster(NIGHTS['too-little-history'][0]);
  expect(savingOf(c, { euros: { [SERVER]: 140 } })).toMatchObject({ servers: 0, serverEuros: 0, priced: false });
});

it('reads only real prices from the settings', () => {
  expect(toPrices(undefined)).toEqual({ euros: {} });
  expect(toPrices({ euros: { a: 1, b: '2', c: -1, d: null }, changedBy: 3, changedAt: 'x' })).toEqual({
    euros: { a: 1 },
  });
});
