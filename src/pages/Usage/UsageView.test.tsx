import React from 'react';
import { render, screen } from '@testing-library/react';
import { topValues } from './api';
import { UsageView } from './UsageView';

let source: { uid: string } | undefined;
jest.mock('../../dataSources', () => ({ findDataSource: () => source }));
jest.mock('./api', () => ({
  ...jest.requireActual('./api'),
  topValues: jest.fn(),
  topLabels: async () => ({ label_values_count_total: 10, label_names_count: 3, cardinality: [] }),
}));

const planLink = () => screen.getByRole('link', { name: /See all you have used/ });

beforeEach(() => {
  source = { uid: 'm' };
  jest.mocked(topValues).mockResolvedValue({
    series_count_total: 9000,
    labels: [
      {
        label_name: '__name__',
        label_values_count: 2,
        series_count: 9000,
        cardinality: [{ label_value: 'up', series_count: 4500 }],
      },
    ],
  });
});

it('says how plans count and what is missing, without claiming that there is a plan', async () => {
  render(<UsageView />);
  expect(await screen.findByText('9,000')).toBeInTheDocument();
  expect(screen.queryByText('No measurements arrive right now')).not.toBeInTheDocument();
  expect(screen.getByText(/count your highest day of the billing month, up to yesterday/)).toBeInTheDocument();
  expect(screen.getByText(/more than your limit, the rest is refused and not counted here/)).toBeInTheDocument();
  expect(screen.queryByText(/your plan/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/You pay for every/)).not.toBeInTheDocument();
  expect(screen.getByText(/Logs, traces and AI units are not on this page/)).toBeInTheDocument();
  expect(planLink()).toHaveAttribute('href', 'https://telopi.com/app/usage');
});

it('says in words that nothing arrives, instead of zeros and empty tables', async () => {
  jest.mocked(topValues).mockResolvedValue({ series_count_total: 0, labels: [] });
  render(<UsageView />);
  expect(await screen.findByText('No measurements arrive right now')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /See how to send data/ })).toHaveAttribute(
    'href',
    'https://telopi.com/app/connect'
  );
  expect(screen.queryByText('data streams right now')).not.toBeInTheDocument();
  expect(screen.queryByRole('table')).not.toBeInTheDocument();
  expect(planLink()).toBeInTheDocument();
});

it('keeps the link to the plan when the numbers do not load', async () => {
  jest.mocked(topValues).mockRejectedValue(new Error('down'));
  render(<UsageView />);
  expect(await screen.findByText('Could not load your usage')).toBeInTheDocument();
  expect(planLink()).toBeInTheDocument();
});

it('keeps the link to the plan without metrics to read', () => {
  source = undefined;
  render(<UsageView />);
  expect(screen.getByText('Nothing to show yet')).toBeInTheDocument();
  expect(planLink()).toBeInTheDocument();
});
