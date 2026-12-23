import React from 'react';
import { render, screen } from '@testing-library/react';
import { UsageView } from './UsageView';

jest.mock('../../dataSources', () => ({ findDataSource: () => ({ uid: 'm' }) }));
jest.mock('./api', () => ({
  ...jest.requireActual('./api'),
  topValues: async () => ({
    series_count_total: 9000,
    labels: [
      {
        label_name: '__name__',
        label_values_count: 2,
        series_count: 9000,
        cardinality: [{ label_value: 'up', series_count: 4500 }],
      },
    ],
  }),
  topLabels: async () => ({ label_values_count_total: 10, label_names_count: 3, cardinality: [] }),
}));

it('says how the plan counts, and where the rest of the plan is', async () => {
  render(<UsageView />);
  expect(await screen.findByText('9,000')).toBeInTheDocument();
  expect(screen.getByText(/Your plan calls them active series and counts the most you had/)).toBeInTheDocument();
  expect(screen.queryByText(/You pay for every/)).not.toBeInTheDocument();
  expect(screen.getByText(/Logs, traces and AI units are not on this page/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /See what you have used of your plan/ })).toHaveAttribute(
    'href',
    'https://telopi.com/app/usage'
  );
});
