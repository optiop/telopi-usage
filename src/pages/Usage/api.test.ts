import { getBackendSrv } from '@grafana/runtime';
import { metricSelector, query, share, topLabels, topValues } from './api';
import { telopiPanelBase, telopiPanelUrl } from '../../telopiPanel';

jest.mock('@grafana/runtime', () => ({ getBackendSrv: jest.fn() }));

describe('cardinality API helpers', () => {
  it('repeats label_names[] and adds selector and limit', () => {
    expect(query({ labelNames: ['__name__'], selector: '{job="x"}', limit: 20 })).toBe(
      'label_names%5B%5D=__name__&selector=%7Bjob%3D%22x%22%7D&limit=20&count_method=active'
    );
  });
  it('counts only what still receives data, as the plan does, in both questions', async () => {
    const get = jest.fn().mockResolvedValue({});
    jest.mocked(getBackendSrv).mockReturnValue({ get } as unknown as ReturnType<typeof getBackendSrv>);
    await topValues('gaas-mimir', '__name__', 20);
    await topLabels('gaas-mimir', 10, '{__name__="up"}');
    const base = '/api/datasources/proxy/uid/gaas-mimir/api/v1/cardinality';
    expect(get.mock.calls.map(([url]) => url)).toEqual([
      `${base}/label_values?label_names%5B%5D=__name__&limit=20&count_method=active`,
      `${base}/label_names?selector=%7B__name__%3D%22up%22%7D&limit=10&count_method=active`,
    ]);
  });
  it('quotes a metric name for a selector', () => {
    expect(metricSelector('up')).toBe('{__name__="up"}');
    expect(metricSelector('a"b')).toBe('{__name__="a\\"b"}');
  });
  it('gives 0 for an empty total', () => {
    expect(share(5, 0)).toBe(0);
    expect(share(5, 10)).toBe(0.5);
  });
});

describe('Telopi panel address', () => {
  it('is stage for stage hosts and prod otherwise', () => {
    expect(telopiPanelBase('play.stage.telopi.com')).toBe('https://stage.telopi.com/app');
    expect(telopiPanelBase('acme.grafana.stage.telopi.com')).toBe('https://stage.telopi.com/app');
    expect(telopiPanelBase('acme.grafana.telopi.com')).toBe('https://telopi.com/app');
    expect(telopiPanelUrl('billing', 'play.telopi.com')).toBe('https://telopi.com/app/billing');
  });
});
