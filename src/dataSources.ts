import { DataSourceInstanceSettings } from '@grafana/data';
import { getDataSourceSrv } from '@grafana/runtime';

/** Telopi provisions these in every tenant's Grafana; elsewhere it is the main one, or any of the same type. */
const PREFERRED: Record<string, string> = {
  prometheus: 'gaas-mimir',
  loki: 'gaas-loki',
  tempo: 'gaas-tempo',
};

export function findDataSource(type: 'prometheus' | 'loki' | 'tempo'): DataSourceInstanceSettings | undefined {
  // The list ends with Grafana's own built-in source, whatever type is asked for.
  const list = getDataSourceSrv()
    .getList({ type })
    .filter((ds) => ds.type === type);
  return list.find((ds) => ds.uid === PREFERRED[type]) ?? list.find((ds) => ds.isDefault) ?? list[0];
}

/** Names of the other data sources whose alert rules Grafana shows. */
export function otherAlertSources(read: Array<string | undefined>): string[] {
  return ['prometheus', 'loki']
    .flatMap((type) =>
      getDataSourceSrv()
        .getList({ type })
        .filter((ds) => ds.type === type)
    )
    .filter((ds) => !read.includes(ds.uid) && (ds.jsonData as { manageAlerts?: boolean })?.manageAlerts !== false)
    .map((ds) => ds.name);
}
