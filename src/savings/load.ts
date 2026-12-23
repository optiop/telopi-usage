import { lastValueFrom } from 'rxjs';
import { getBackendSrv } from '@grafana/runtime';
import pluginJson from '../plugin.json';
import { Advice, DAY, readAdvice, Sample } from './advice';
import { Prices, toPrices } from './prices';

/** How far back to look for the last night that worked. */
export const LOOK_BACK_DAYS = 9;

export type Loaded =
  | { state: 'advice'; advice: Advice }
  /** Kubernetes data arrives, but no night has worked it out yet. */
  | { state: 'not-yet' }
  | { state: 'no-kubernetes' };

const SETTINGS = `/api/plugins/${pluginJson.id}/settings`;

async function call<T>(
  method: 'GET' | 'POST',
  url: string,
  more: { params?: object; data?: unknown } = {}
): Promise<T> {
  const answer = await lastValueFrom(getBackendSrv().fetch<T>({ url, method, showErrorAlert: false, ...more }));
  return answer.data;
}

interface QueryResponse {
  data: {
    result: Array<{ metric: Record<string, string>; value?: [number, string]; values?: Array<[number, string]> }>;
  };
}

async function ask(uid: string, query: string, time: number): Promise<Sample[]> {
  const answer = await call<QueryResponse>(
    'GET',
    `/api/datasources/proxy/uid/${encodeURIComponent(uid)}/api/v1/query`,
    { params: { query, time: String(time) } }
  );
  return answer.data.result.map((r) => ({ metric: r.metric, values: r.values ?? (r.value ? [r.value] : []) }));
}

export async function loadAdvice(metrics: string, now = Date.now()): Promise<Loaded> {
  const to = Math.floor(now / 1000);
  const nights = await ask(metrics, `telopi_advice_window_days[${LOOK_BACK_DAYS}d]`, to);
  const at = Math.max(0, ...nights.flatMap((s) => s.values.map(([t]) => Math.round(t))));
  if (at > 0) {
    // The raw samples of that one night. They all carry the same time.
    const samples = await ask(metrics, '{__name__=~"telopi_advice_.+"}[1m]', at + 1);
    return { state: 'advice', advice: readAdvice(samples, at) };
  }
  const nodes = await ask(metrics, 'count(last_over_time(kube_node_status_allocatable[1d]))', to);
  return { state: nodes.length > 0 ? 'not-yet' : 'no-kubernetes' };
}

/** A night starts by 05:00 UTC and takes less than two hours. */
export const isLate = (advice: Advice, now: number) => now / 1000 - advice.at > DAY + 6 * 3600;

interface Settings {
  enabled?: boolean;
  pinned?: boolean;
  jsonData?: Record<string, unknown> | null;
}

export async function loadPrices(): Promise<Prices> {
  return toPrices((await call<Settings>('GET', SETTINGS)).jsonData?.prices);
}

/** Changes the prices in `changes` and keeps all others, also one that a colleague saved meanwhile. */
export async function savePrices(changes: Record<string, number | undefined>, by: string): Promise<Prices> {
  const { enabled = true, pinned = true, jsonData } = await call<Settings>('GET', SETTINGS);
  const euros = { ...toPrices(jsonData?.prices).euros };
  for (const [key, price] of Object.entries(changes)) {
    if (price === undefined) {
      delete euros[key];
    } else {
      euros[key] = price;
    }
  }
  const prices: Prices = { euros, changedBy: by, changedAt: new Date().toISOString() };
  await call('POST', SETTINGS, { data: { enabled, pinned, jsonData: { ...jsonData, prices } } });
  return prices;
}
