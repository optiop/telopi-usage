import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { AppRoutes } from './App';

// The real pages would load all of Grafana; only the redirects are under test here.
jest.mock('@grafana/scenes', () => ({
  SceneApp: jest.fn(),
  useSceneApp: () => ({ Component: () => <div>scenes</div> }),
}));
jest.mock('../../pages/AlertReport/alertReportPage', () => ({ alertReportPage: {}, alertReportAlone: {} }));
jest.mock('../../pages/Savings/savingsPage', () => ({ savingsPage: {}, savingsAlone: {} }));
jest.mock('../../pages/Usage/usagePage', () => ({ usagePage: {} }));

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

function at(path: string, mountedAt = '/a/optiop-telopiusage-app') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={`${mountedAt}/*`} element={<AppRoutes />} />
      </Routes>
      <Where />
    </MemoryRouter>
  );
  return screen.getByTestId('where').textContent;
}

describe('AppRoutes', () => {
  it.each([
    ['/a/optiop-telopiusage-app/cardinality', '/a/optiop-telopiusage-app/usage'],
    ['/a/optiop-telopiusage-app', '/a/optiop-telopiusage-app/usage'],
    ['/a/optiop-telopiusage-app/usage', '/a/optiop-telopiusage-app/usage'],
  ])('sends %s to %s', (from, to) => {
    expect(at(from)).toBe(to);
  });

  it.each(['alert-report', 'savings-and-risks'])('stays on %s where Grafana mounts it at its own address', (name) => {
    const page = `/a/optiop-telopiusage-app/${name}`;
    expect(at(page, page)).toBe(page);
    expect(screen.getByText('scenes')).toBeInTheDocument();
  });
});
