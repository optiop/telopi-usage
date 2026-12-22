import { findDataSource, otherAlertSources } from './dataSources';

let list: Array<{ uid: string; type: string; isDefault?: boolean; name?: string; jsonData?: object }>;
jest.mock('@grafana/runtime', () => ({
  getDataSourceSrv: () => ({
    getList: ({ type }: { type: string }) => list.filter((d) => d.type === type || d.uid === 'grafana'),
  }),
}));

const builtIn = { uid: 'grafana', type: 'datasource' };

it("takes Telopi's own, else the main one, else any of the type", () => {
  list = [{ uid: 'a', type: 'prometheus' }, { uid: 'gaas-mimir', type: 'prometheus' }, builtIn];
  expect(findDataSource('prometheus')?.uid).toBe('gaas-mimir');
  list = [{ uid: 'a', type: 'prometheus' }, { uid: 'b', type: 'prometheus', isDefault: true }, builtIn];
  expect(findDataSource('prometheus')?.uid).toBe('b');
  list = [{ uid: 'a', type: 'prometheus' }, builtIn];
  expect(findDataSource('prometheus')?.uid).toBe('a');
});

it("does not take Grafana's built-in one for want of another", () => {
  list = [builtIn];
  expect(findDataSource('prometheus')).toBeUndefined();
});

it('names the other places Grafana shows alert rules from', () => {
  list = [
    { uid: 'a', type: 'prometheus', name: 'A' },
    { uid: 'b', type: 'prometheus', name: 'B', jsonData: {} },
    { uid: 'c', type: 'prometheus', name: 'C', jsonData: { manageAlerts: false } },
    { uid: 'd', type: 'loki', name: 'D' },
    builtIn,
  ];
  expect(otherAlertSources(['a', undefined])).toEqual(['B', 'D']);
});
