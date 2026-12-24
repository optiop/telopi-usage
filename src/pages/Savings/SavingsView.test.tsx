import React from 'react';
import { fireEvent, render, screen, waitForElementToBeRemoved, within } from '@testing-library/react';
import { Advice, readAdvice } from '../../savings/advice';
import { Loaded, loadAdvice, loadPrices, savePrices } from '../../savings/load';
import { Prices } from '../../savings/prices';
import { NIGHT, night, NIGHTS } from '../../savings/testdata/example';
import { SavingsView } from './SavingsView';

jest.mock('../../savings/load', () => ({
  ...jest.requireActual('../../savings/load'),
  loadAdvice: jest.fn(),
  loadPrices: jest.fn(),
  savePrices: jest.fn(),
}));
jest.mock('../../dataSources', () => ({ findDataSource: () => ({ uid: 'm', name: 'Metrics' }) }));
const mockUser = { orgRole: 'Admin', name: 'Tom Berger' };
jest.mock('@grafana/runtime', () => ({
  ...jest.requireActual('@grafana/runtime'),
  config: {
    get bootData() {
      return { user: mockUser };
    },
  },
}));

const PRICED: Prices = { euros: { 'server/m5.xlarge/eu-central-1': 140, 'storage/gp3': 0.09 } };
const advice = (name: string): Advice => readAdvice(night(NIGHTS[name]), NIGHT);

async function show(loaded: Loaded | string | Error, prices: Prices | Error = { euros: {} }) {
  if (loaded instanceof Error) {
    jest.mocked(loadAdvice).mockRejectedValue(loaded);
  } else {
    const found: Loaded = typeof loaded === 'string' ? { state: 'advice', advice: advice(loaded) } : loaded;
    jest.mocked(loadAdvice).mockResolvedValue(found);
  }
  jest
    .mocked(loadPrices)
    .mockImplementation(() => (prices instanceof Error ? Promise.reject(prices) : Promise.resolve(prices)));
  render(<SavingsView />);
  await waitForElementToBeRemoved(() => screen.queryByText('Loading your savings and risks'));
}

const card = (name: string) => within(screen.getByRole('region', { name }));

beforeEach(() => {
  mockUser.orgRole = 'Admin';
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(Date, 'now').mockReturnValue((NIGHT + 6 * 3600) * 1000);
});
afterEach(() => jest.restoreAllMocks());

it('says €0 and what to fix first', async () => {
  await show('nothing-to-save');
  expect(card('You could save').getByText('€0 a month')).toBeInTheDocument();
  expect(
    card('You could save').getByText(/We found none of your 3 servers to be spare. Fix the programs below first./)
  ).toBeInTheDocument();
  expect(card('At risk').getByText('7 programs')).toBeInTheDocument();
  const list = card('Fix these first: they could run out of memory');
  expect(list.getAllByRole('listitem')).toHaveLength(5);
  fireEvent.click(list.getByRole('button', { name: 'Show 2 more' }));
  expect(list.getAllByRole('listitem')).toHaveLength(7);
  expect(screen.queryByRole('region', { name: 'Your prices' })).not.toBeInTheDocument();
});

it('says where every number comes from, and for which days', async () => {
  await show('a-server-can-go', PRICED);
  for (const region of screen.getAllByRole('region').filter((r) => r.getAttribute('aria-label') !== 'Your prices')) {
    if (region.getAttribute('aria-label')) {
      expect(region).toHaveTextContent('Kubernetes metrics, 25 November to 23 December');
    }
  }
  expect(card('You could save').getByText(/, and your prices$/)).toBeInTheDocument();
});

it('counts euros only with the typed prices', async () => {
  await show('a-server-can-go');
  expect(card('You could save').getByText('1 server, 2 volumes')).toBeInTheDocument();
  expect(card('You could save').queryByText(/€/)).not.toBeInTheDocument();
  expect(screen.getAllByText('No price yet')).toHaveLength(2);

  jest.mocked(savePrices).mockResolvedValue(PRICED);
  fireEvent.change(screen.getByLabelText('m5.xlarge'), { target: { value: '140' } });
  fireEvent.change(screen.getByLabelText('gp3 storage'), { target: { value: '0.09' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save prices' }));
  expect(await screen.findByText('Up to €153 a month')).toBeInTheDocument();
  expect(savePrices).toHaveBeenCalledWith(PRICED.euros, 'Tom Berger');
  expect(
    screen.getByText(
      /1 of your 4 servers looks spare: €140. One more is already kept in reserve. 2 volumes no program opened: €13. You save it only after/
    )
  ).toBeInTheDocument();
  expect(screen.getByText(/If you have a contract, only once it ends/)).toBeInTheDocument();
  expect(screen.getByText('Saved.')).toBeInTheDocument();
});

it('does not save a price that is no number', async () => {
  jest.mocked(savePrices).mockClear();
  await show('a-server-can-go');
  fireEvent.change(screen.getByLabelText('m5.xlarge'), { target: { value: 'abc' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save prices' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Type a number, such as 140 or 35.99.');
  expect(savePrices).not.toHaveBeenCalled();
});

it('keeps what was typed when saving fails', async () => {
  await show('a-server-can-go');
  jest.mocked(savePrices).mockRejectedValue(new Error('403'));
  fireEvent.change(screen.getByLabelText('m5.xlarge'), { target: { value: '140' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save prices' }));
  expect(await screen.findByText(/We could not save them/)).toBeInTheDocument();
  expect(screen.getByLabelText('m5.xlarge')).toHaveValue('140');
});

it('lets only admins change the prices', async () => {
  mockUser.orgRole = 'Editor';
  await show('a-server-can-go', PRICED);
  expect(screen.getByLabelText('m5.xlarge')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Save prices' })).not.toBeInTheDocument();
});

it('does not ask those for prices who cannot type them in', async () => {
  mockUser.orgRole = 'Viewer';
  await show('a-server-can-go');
  expect(card('You could save').getByText('There is no price to show yet.')).toBeInTheDocument();
  expect(screen.queryByText(/Type in what you pay/)).not.toBeInTheDocument();
});

it('shows a sum that is the sum of its parts', async () => {
  await show('a-server-can-go', { euros: { 'server/m5.xlarge/eu-central-1': 140.6, 'storage/gp3': 0.09 } });
  expect(
    screen.getByText(/looks spare: €140. One more is already kept in reserve. 2 volumes no program opened: €13./)
  ).toBeInTheDocument();
  expect(screen.getByText('Up to €153 a month')).toBeInTheDocument();
});

it('says that it did not check every program when the job left some out', async () => {
  const all = readAdvice(night(NIGHTS['nothing-to-fix'], { leftOut: 12 }), NIGHT);
  await show({ state: 'advice', advice: all });
  expect(screen.getByText('No program we checked is short of memory')).toBeInTheDocument();
  expect(card('At risk').getByText(/12 more programs are not checked here/)).toBeInTheDocument();
});

it('does not claim that programs use what they reserve', async () => {
  await show('two-clusters');
  expect(card('Reserved, not used').getByText(/We found nothing that is safe to lower/)).toBeInTheDocument();
});

it('shows no euros when the prices could not be read', async () => {
  await show('a-server-can-go', new Error('no'));
  expect(screen.getByText('We could not read your prices')).toBeInTheDocument();
  expect(screen.queryByText(/no price to show/)).not.toBeInTheDocument();
  expect(screen.queryByText(/€\d/)).not.toBeInTheDocument();
  expect(screen.queryByLabelText('m5.xlarge')).not.toBeInTheDocument();
});

it('shows no price for servers whose type is missing, and says so', async () => {
  await show('type-not-known', { euros: { 'server//': 99 } });
  expect(card('You could save').getByText('1 server')).toBeInTheDocument();
  expect(card('You could save').getByText(/1 server without a price, as we do not know its type/)).toBeInTheDocument();
  expect(screen.getByText('We do not know the type of your servers')).toBeInTheDocument();
  expect(screen.queryByText(/€\d/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /your prices/ })).not.toBeInTheDocument();
});

it('promises nothing from too little history, but warns', async () => {
  await show('too-little-history', PRICED);
  expect(card('You could save').getByText('Too early to say')).toBeInTheDocument();
  // One held program with three copies is one program.
  expect(card('You could save').getByText(/Of 3 programs we cannot say yet/)).toBeInTheDocument();
  expect(card('At risk').getByText('1 program')).toBeInTheDocument();
  expect(card('Reserved, not used').getByText('Too early to say')).toBeInTheDocument();
  expect(screen.getByText(/Numbers from the last 9 days/)).toBeInTheDocument();
  expect(screen.queryByText(/€\d|can go|spare/)).not.toBeInTheDocument();
});

it('promises no saving where only fourteen days are kept, and does not say that all 28 were read', async () => {
  await show('fourteen-days-kept', PRICED);
  expect(card('You could save').getByText('Too early to say')).toBeInTheDocument();
  expect(card('You could save').getByText(/keeps fewer days does not get there/)).toBeInTheDocument();
  expect(screen.getByText(/25 November to 23 December, with days missing, worked out on/)).toBeInTheDocument();
  expect(screen.getByText(/Numbers from the last 13 days/)).toBeInTheDocument();
  expect(card('At risk').getByText('1 program')).toBeInTheDocument();
  expect(screen.queryByText(/€\d|can go|spare|your plan/i)).not.toBeInTheDocument();
});

it('says that days are missing only of the cluster it shows', async () => {
  const [short] = NIGHTS['fourteen-days-kept'];
  const [whole] = NIGHTS['nothing-to-save'];
  const both = readAdvice(night([whole, { ...short, cluster: 'staging' }]), NIGHT);
  await show({ state: 'advice', advice: both });
  expect(screen.queryByText(/with days missing/)).not.toBeInTheDocument();
});

it('says why it is too early when only an unlisted young pod holds the servers back', async () => {
  const servers = [{ type: 'a', have: 3, needed: 2, canGo: 1, held: ['programs'], heldPrograms: 1 }];
  const found = readAdvice(night([{ programs: NIGHTS['nothing-to-fix'][0].programs, servers }]), NIGHT);
  await show({ state: 'advice', advice: found });
  expect(screen.getByText('Something on these servers has too few days of data.')).toBeInTheDocument();
});

it('says when nothing is short of memory, with one server', async () => {
  await show('nothing-to-fix');
  expect(screen.getByText('No program we checked is short of memory')).toBeInTheDocument();
  // Not that each reserves its highest use: a short peak above it is no risk.
  expect(screen.getByText(/Each stayed within what it reserves today at least 95% of the time/)).toBeInTheDocument();
  expect(card('You could save').getByText(/You have one server/)).toBeInTheDocument();
});

it('offers a choice only between several clusters', async () => {
  await show('two-clusters');
  expect(screen.getByLabelText('Environment')).toHaveValue('production');
});

it('names the only cluster without a choice', async () => {
  await show('nothing-to-save');
  expect(screen.queryByLabelText('Environment')).not.toBeInTheDocument();
  expect(screen.getByText(/Environment production/)).toBeInTheDocument();
});

it('says when last night is missing', async () => {
  jest.spyOn(Date, 'now').mockReturnValue((NIGHT + 40 * 3600) * 1000);
  await show('nothing-to-save');
  expect(screen.getByText('These numbers are from 23 December')).toBeInTheDocument();
  // It can also be that the calculation is off, or that nothing is sent any more.
  expect(screen.queryByText(/tonight|did not finish/)).not.toBeInTheDocument();
});

it.each<[Loaded | Error, string]>([
  [{ state: 'no-kubernetes' }, 'No Kubernetes cluster sends data yet'],
  [{ state: 'not-yet' }, 'There are no numbers here yet'],
  [new Error('no'), 'We could not load this page'],
])('has an answer without numbers, %#', async (loaded, title) => {
  await show(loaded);
  expect(screen.getByText(title)).toBeInTheDocument();
});

it.each(['not-yet', 'no-kubernetes'] as const)('promises no numbers by a day, %s', async (state) => {
  await show({ state });
  expect(screen.getByText(/once this is switched on for your Grafana/)).toBeInTheDocument();
  expect(screen.getByText(/a Grafana that keeps fewer days shows none/)).toBeInTheDocument();
  expect(screen.queryByText(/every night|tonight|tomorrow/i)).not.toBeInTheDocument();
});

it('says of servers whose processor was not checked only what was checked', async () => {
  await show('memory-only', PRICED);
  expect(card('You could save').getByText('Not known yet')).toBeInTheDocument();
  const box = card('We checked only the memory of your servers');
  expect(box.getByText('Not checked')).toBeInTheDocument();
  expect(box.getByText('So we cannot say whether one is spare.')).toBeInTheDocument();
  expect(screen.queryByText(/€\d|can go|looks? spare|Remove it/)).not.toBeInTheDocument();
});

it('still counts a volume where the processor was not checked, and no server', async () => {
  const [only] = NIGHTS['memory-only'];
  const found = readAdvice(night([{ ...only, volumes: [['old', 100, 'gp3']] }]), NIGHT);
  await show({ state: 'advice', advice: found }, PRICED);
  expect(card('You could save').getByText('Up to €9 a month')).toBeInTheDocument();
  expect(
    card('You could save').getByText(/For your servers we checked memory, but not the processor/)
  ).toBeInTheDocument();
});

it('names next to a spare server what it cannot see, and never says that it can go', async () => {
  await show('a-server-can-go', PRICED);
  const box = card('1 server looks spare');
  expect(box.getByText('5.2 cores used, 3 servers have 12 cores')).toBeInTheDocument();
  expect(box.getByText(/The 3 servers that stay already include one in reserve/)).toBeInTheDocument();
  expect(box.getByText(/Do not remove a server that runs Kubernetes itself/)).toBeInTheDocument();
  expect(
    card('Volumes no program opened').getByText(/switched off or runs rarely may still need one/)
  ).toBeInTheDocument();
  expect(card('Reserved but not used').getByText(/a lower number starts more of them/)).toBeInTheDocument();
  expect(screen.queryByText(/can go|nobody uses/)).not.toBeInTheDocument();
});

it('explains how it was worked out', async () => {
  await show('nothing-to-save');
  fireEvent.click(screen.getByRole('button', { name: 'How we worked this out' }));
  expect(screen.getByText(/We never advise less memory than a program used at its highest/)).toBeInTheDocument();
});
