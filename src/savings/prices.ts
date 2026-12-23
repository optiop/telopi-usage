import { Cluster, Servers, serversThatGo, Volume } from './advice';

/**
 * What the customer pays, typed in by them and kept in this app's settings.
 * Telopi knows no price: without one, a saving is said in servers, not in euros.
 */

export interface Prices {
  /** Euros a month without VAT, by `serverKey` and `volumeKey`. */
  euros: Record<string, number>;
  changedBy?: string;
  /** ISO time. */
  changedAt?: string;
}

export const NO_PRICES: Prices = { euros: {} };

/** Undefined where the type is not known: a price nobody can look up is not asked for. */
export function serverKey(s: Servers): string | undefined {
  return s.type && `server/${s.type}/${s.region ?? ''}`;
}

export function volumeKey(v: Volume): string {
  return `storage/${v.storageClass ?? ''}`;
}

const GIB = 2 ** 30;

export interface PriceLine {
  key: string;
  kind: 'server' | 'storage';
  name: string;
  /** Servers that can go, or GB nobody uses. */
  amount: number;
  servers?: Servers;
  volumes?: Volume[];
}

/** What a price is needed for: only what can go. */
export function priceLines(cluster: Cluster): PriceLine[] {
  const lines = new Map<string, PriceLine>();
  for (const servers of serversThatGo(cluster)) {
    const key = serverKey(servers);
    if (key) {
      const line = lines.get(key);
      if (line) {
        line.amount += servers.canGo;
      } else {
        lines.set(key, { key, kind: 'server', name: servers.type!, amount: servers.canGo, servers });
      }
    }
  }
  for (const volume of cluster.volumes) {
    const key = volumeKey(volume);
    const line: PriceLine = lines.get(key) ?? {
      key,
      kind: 'storage',
      name: volume.storageClass ? `${volume.storageClass} storage` : 'Storage',
      amount: 0,
      volumes: [],
    };
    line.amount += volume.bytes / GIB;
    line.volumes!.push(volume);
    lines.set(key, line);
  }
  return [...lines.values()];
}

export interface Saving {
  servers: number;
  volumes: number;
  serverEuros: number;
  volumeEuros: number;
  /** Something that can go has a price. */
  priced: boolean;
  /** Things that can go and have no price yet, but could get one. */
  unpriced: number;
  /** Servers that can go and whose type is not known, so that they get no price. */
  untyped: number;
}

export function savingOf(cluster: Cluster, { euros }: Prices): Saving {
  const go = serversThatGo(cluster);
  const saving: Saving = {
    servers: go.reduce((n, s) => n + s.canGo, 0),
    volumes: cluster.volumes.length,
    serverEuros: 0,
    volumeEuros: 0,
    priced: false,
    unpriced: 0,
    untyped: 0,
  };
  const add = (key: string | undefined, amount: number, to: 'serverEuros' | 'volumeEuros') => {
    if (key && euros[key] > 0) {
      saving[to] += euros[key] * amount;
      saving.priced = true;
    } else if (key) {
      saving.unpriced += 1;
    }
  };
  for (const s of go) {
    const key = serverKey(s);
    saving.untyped += key ? 0 : s.canGo;
    add(key, s.canGo, 'serverEuros');
  }
  for (const v of cluster.volumes) {
    add(volumeKey(v), v.bytes / GIB, 'volumeEuros');
  }
  return saving;
}

/** "140", "35.99" or "35,99"; undefined for an empty field, NaN for anything else. "1,400" and "1.400" could be either, so they are neither. */
export function parsePrice(text: string): number | undefined {
  const typed = text.trim();
  if (typed === '') {
    return undefined;
  }
  if (!/^\d{1,6}([.,]\d{1,4})?$/.test(typed) || /^[1-9]\d{0,2}[.,]\d{3}$/.test(typed)) {
    return NaN;
  }
  const price = Number(typed.replace(',', '.'));
  return price > 0 ? price : NaN;
}

/** Only what can be read as prices, whatever else is in the settings. */
export function toPrices(stored: unknown): Prices {
  const s = (stored ?? {}) as Partial<Prices>;
  const euros = Object.entries(s.euros ?? {}).filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v > 0);
  return {
    euros: Object.fromEntries(euros),
    changedBy: typeof s.changedBy === 'string' ? s.changedBy : undefined,
    changedAt: typeof s.changedAt === 'string' && Number.isFinite(Date.parse(s.changedAt)) ? s.changedAt : undefined,
  };
}
