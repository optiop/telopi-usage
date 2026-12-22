import React from 'react';
import { fireEvent, render, screen, waitForElementToBeRemoved } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Grade } from '../../alertReport/grade';
import { loadAlertReport } from '../../alertReport/load';
import { ReportRow } from '../../alertReport/report';
import { AlertReportView } from './AlertReportView';

jest.mock('../../alertReport/load', () => ({ loadAlertReport: jest.fn() }));
let sources: Record<string, { uid: string; name: string } | undefined>;
let elsewhere: string[] = [];
jest.mock('../../dataSources', () => ({
  findDataSource: (type: string) => sources[type],
  otherAlertSources: () => elsewhere,
}));

const load = jest.mocked(loadAlertReport);

function row(name: string, grade: Grade, over: Partial<ReportRow> = {}): ReportRow {
  return {
    name,
    grade,
    source: 'm',
    folder: 'f',
    group: 'g',
    alwaysOn: false,
    data: 'arrives',
    onLogs: false,
    historyDays: 30,
    evidence: { fired: 20, occasions: 20, days: 5, cameBack: 0, short: 0, longestSeconds: 600, onNow: false },
    ...over,
  };
}

async function show(rows: ReportRow[], over = {}) {
  load.mockResolvedValue({ rows, historyDays: 30, unread: [], ...over });
  render(
    <MemoryRouter>
      <AlertReportView />
    </MemoryRouter>
  );
  await waitForElementToBeRemoved(() => screen.queryByRole('status'));
}

beforeEach(() => {
  sources = { prometheus: { uid: 'm', name: 'Metrics' }, loki: { uid: 'l', name: 'Logs' } };
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

it('puts what needs a look first and folds the rest away', async () => {
  await show([row('Noisy', 'too-noisy'), row('Fine', 'healthy'), row('Unused', 'not-in-use')]);
  expect(screen.getByText('1 of 3 alerts needs a look')).toBeInTheDocument();
  expect(screen.getByText('Fired 20 times on 5 days.')).toBeInTheDocument();
  expect(screen.queryByText('Fine')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Healthy, 1/ }));
  expect(screen.getByText('Fine')).toBeInTheDocument();
});

it('opens an alert with its numbers and the way to its rule', async () => {
  await show([row('Noisy', 'too-noisy')]);
  const button = screen.getByRole('button', { name: /Noisy/ });
  expect(button).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(button);
  expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('10 min')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Open the alert rule/ })).toHaveAttribute(
    'href',
    '/alerting/Metrics/Noisy/find'
  );
});

it('says when nothing needs a look, and how much history there is', async () => {
  await show([row('A', 'healthy'), row('B', 'quiet')], { historyDays: 23.4 });
  expect(screen.getByText('None of your 2 alerts needs a look')).toBeInTheDocument();
  expect(screen.getByText(/alert history for 23 of the last 30 days/)).toBeInTheDocument();
});

it('says when it starts while it is too early', async () => {
  jest.useFakeTimers({
    now: Date.UTC(2026, 11, 22, 12),
    doNotFake: ['setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask'],
  });
  await show([row('A', 'too-early', { historyDays: 4 }), row('B', 'not-in-use')], { historyDays: 4 });
  jest.useRealTimers();
  expect(screen.getByText(/That is on 1 January, if your Grafana keeps them/)).toBeInTheDocument();
  expect(screen.queryByText(/a look$/)).not.toBeInTheDocument();
});

it('says what is missing when no alert is recorded', async () => {
  await show([row('A', 'no-history', { source: 'grafana', uid: 'u' })]);
  expect(screen.getByText('There is no alert history here')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /How to turn it on/ })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /No grade, 1/ }));
  expect(screen.getByText('[unified_alerting.state_history]')).toBeInTheDocument();
});

it('lists alerts without a grade in a group of their own, with only the settings that fit them', async () => {
  await show([
    row('A', 'healthy'),
    row('B', 'no-history', { source: 'l', onLogs: true }),
    row('C', 'no-history', { source: 'l', onLogs: true }),
  ]);
  expect(screen.getByText('None of your 3 alerts needs a look')).toBeInTheDocument();
  const group = screen.getByRole('button', { name: /No grade, 2.*Nothing records when they fire/ });
  expect(screen.queryByText('Looks at logs.')).not.toBeInTheDocument();
  fireEvent.click(group);
  expect(screen.getAllByText('Looks at logs.')).toHaveLength(2);
  expect(screen.getByText('ruler.remote_write')).toBeInTheDocument();
  expect(screen.queryByText('[unified_alerting.state_history]')).not.toBeInTheDocument();
  expect(screen.getByText(/have not fired since/)).toBeInTheDocument();
});

it('does not say that alerts have not fired when one is on', async () => {
  const on = row('B', 'no-history', { onLogs: true });
  await show([row('A', 'healthy'), { ...on, evidence: { ...on.evidence, onNow: true } }]);
  fireEvent.click(screen.getByRole('button', { name: /No grade, 1/ }));
  expect(screen.getByText('Looks at logs. It is on now.')).toBeInTheDocument();
  expect(screen.queryByText(/have not fired since/)).not.toBeInTheDocument();
});

it('says when some rules could not be read, and does not claim there are none', async () => {
  await show([], { unread: ['grafana'] });
  expect(screen.getByText('Some alerts are missing here')).toBeInTheDocument();
  expect(screen.queryByText('You have no alert rules yet')).not.toBeInTheDocument();
});

it('says which places are not in the report', async () => {
  elsewhere = ['Metrics of another team'];
  await show([row('A', 'quiet')]);
  elsewhere = [];
  expect(screen.getByText(/kept in Metrics of another team are not looked at/)).toBeInTheDocument();
});

it('says when there are no rules', async () => {
  await show([]);
  expect(screen.getByRole('link', { name: 'New alert rule' })).toHaveAttribute('href', '/alerting/new');
});

it('says when there is no place to read from', () => {
  sources = {};
  render(
    <MemoryRouter>
      <AlertReportView />
    </MemoryRouter>
  );
  expect(screen.getByText(/not connected to either/)).toBeInTheDocument();
});

it('can try again after a failure', async () => {
  load.mockRejectedValueOnce(new Error('502'));
  render(
    <MemoryRouter>
      <AlertReportView />
    </MemoryRouter>
  );
  const again = await screen.findByRole('button', { name: 'Try again' });
  load.mockResolvedValue({ rows: [row('A', 'healthy')], historyDays: 30, unread: [] });
  fireEvent.click(again);
  expect(await screen.findByText('Your alert does not need a look')).toBeInTheDocument();
});
