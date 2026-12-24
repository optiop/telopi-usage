import type { Sample } from '../advice';

/** What a night stores, in the shape and with the labels of the job in optiop/gaas (resource-advice.py). Names are made up. */

export const NIGHT = Date.UTC(2026, 11, 23, 2, 48) / 1000;
const MB = 2 ** 20;
const GB = 2 ** 30;

interface P {
  name: string;
  namespace?: string;
  container?: string;
  copies?: number;
  days?: number;
  held?: string[];
  /** now, advised */
  cpu?: [number?, number?];
  /** MB: now, advised, limit now, limit advised, highest, highest of what cannot be freed */
  memory?: [number?, number?, number?, number?, number?, number?];
}

interface S {
  type?: string;
  region?: string;
  cores?: number;
  gib?: number;
  have: number;
  needed: number;
  canGo: number;
  held?: string[];
  heldPrograms?: number;
  /** GB used at the busiest hour. */
  highest?: number;
  /** Cores used at the busiest moment; left out by a job that checks memory only. */
  cpuHighest?: number;
}

export interface Night {
  cluster?: string;
  programs?: P[];
  servers?: S[];
  /** name, GB, storage class */
  volumes?: Array<[string, number, string?]>;
}

export function night(clusters: Night[], { at = NIGHT, leftOut = 0 } = {}): Sample[] {
  const out: Sample[] = [];
  const add = (name: string, labels: Record<string, string | undefined>, value?: number) => {
    if (value !== undefined) {
      const known = Object.entries(labels).filter((l): l is [string, string] => !!l[1]);
      out.push({
        metric: { __name__: name, job: 'resource-advice', ...Object.fromEntries(known) },
        values: [[at, String(value)]],
      });
    }
  };
  for (const { cluster = 'production', programs = [], servers = [], volumes = [] } of clusters) {
    for (const p of programs) {
      const labels = {
        cluster,
        namespace: p.namespace ?? 'shop',
        kind: 'Deployment',
        workload: p.name,
        container: p.container ?? p.name,
      };
      const put = (resource: string, figure: string, value?: number) =>
        add('telopi_advice_program', { ...labels, resource, figure }, value);
      const [now, advised, limitNow, limitAdvised, highest, unfreeable] = (p.memory ?? []).map((v) => v && v * MB);
      put('cpu', 'request_now', p.cpu?.[0]);
      put('cpu', 'request_advised', p.cpu?.[1]);
      put('memory', 'request_now', now);
      put('memory', 'request_advised', advised);
      put('memory', 'limit_now', limitNow);
      put('memory', 'limit_advised', limitAdvised);
      put('memory', 'highest_use', highest);
      put('memory', 'highest_unfreeable', unfreeable);
      add('telopi_advice_program_copies', labels, p.copies ?? 1);
      add('telopi_advice_program_days', labels, p.days ?? 28);
      p.held?.forEach((reason) => add('telopi_advice_program_held', { ...labels, reason }, 1));
    }
    for (const s of servers) {
      const gib = s.gib ?? 16;
      const labels = {
        cluster,
        instance_type: s.type,
        region: s.region,
        cores: String(s.cores ?? 4),
        memory_gib: String(gib),
      };
      const figures = {
        have: s.have,
        needed: s.needed,
        can_go: s.canGo,
        held_programs: s.heldPrograms ?? 0,
        memory_have: s.have * gib * GB,
        memory_highest: (s.highest ?? 20) * GB,
        cpu_have: s.have * (s.cores ?? 4),
        cpu_highest: s.cpuHighest,
      };
      Object.entries(figures).forEach(([figure, v]) => add('telopi_advice_servers', { ...labels, figure }, v));
      s.held?.forEach((reason) => add('telopi_advice_servers_held', { ...labels, reason }, 1));
    }
    for (const [name, gb, storageclass] of volumes) {
      add(
        'telopi_advice_unused_volume_bytes',
        { cluster, namespace: 'shop', persistentvolumeclaim: name, storageclass },
        gb * GB
      );
    }
  }
  add('telopi_advice_window_days', {}, 28);
  add('telopi_advice_programs_left_out', {}, leftOut);
  return out;
}

export const RISKY: P[] = [
  { name: 'search', copies: 3, held: ['killed'], cpu: [0.2, 0.2], memory: [256, 576, 1024, 1280, 1024] },
  { name: 'checkout', copies: 2, cpu: [0.2, 0.2], memory: [256, 1088, 1024, 1280, 1024] },
  { name: 'orders-db', copies: 3, cpu: [0.5, 0.5], memory: [512, 1216, 1536, 1536, 1129] },
  { name: 'mail', cpu: [0.1, 0.1], memory: [undefined, 96, undefined, 112, 80] },
  { name: 'invoices', cpu: [0.1, 0.1], memory: [128, 192, 512, 512, 160] },
  { name: 'stock', cpu: [0.1, 0.1], memory: [128, 176, 512, 512, 150] },
  { name: 'images', cpu: [0.1, 0.1], memory: [128, 160, 512, 512, 140] },
];

export const ROOMY: P[] = [
  { name: 'recommendation', cpu: [0.1, 0.1], memory: [500, 64, 500, 500, 49] },
  { name: 'gateway', copies: 2, cpu: [1, 0.2], memory: [256, 256, 512, 512, 220] },
  { name: 'reports', copies: 2, cpu: [1, 0.05], memory: [2048, 256, 2048, 2048, 200] },
];

const TYPE = { type: 'm5.xlarge', region: 'eu-central-1' };

/** The states of the design, and those the ticket asks for. */
export const NIGHTS: Record<string, Night[]> = {
  'nothing-to-save': [{ programs: [...RISKY, ...ROOMY], servers: [{ ...TYPE, have: 3, needed: 3, canGo: 0 }] }],
  'a-server-can-go': [
    {
      programs: [...RISKY.slice(1), ...ROOMY],
      servers: [{ ...TYPE, have: 4, needed: 3, canGo: 1, highest: 31, cpuHighest: 5.2 }],
      volumes: [
        ['old-orders-db', 100, 'gp3'],
        ['test-import', 50, 'gp3'],
      ],
    },
  ],
  'type-not-known': [{ programs: ROOMY, servers: [{ have: 4, needed: 3, canGo: 1, highest: 31, cpuHighest: 5.2 }] }],
  'memory-only': [{ programs: ROOMY, servers: [{ ...TYPE, have: 4, needed: 3, canGo: 1, highest: 31 }] }],
  'too-little-history': [
    {
      programs: [
        { name: 'search', copies: 3, days: 9, held: ['few_data', 'killed'], memory: [256, 576, 1024, 1280, 1024] },
        { name: 'gateway', days: 9, held: ['few_data'], cpu: [1, 0.2], memory: [512, 256, 512, 512, 200] },
        { name: 'new', days: 2, held: ['few_data'], cpu: [0.1], memory: [64, undefined, 128, undefined, 40] },
      ],
      servers: [{ ...TYPE, have: 3, needed: 2, canGo: 1, held: ['few_data', 'programs'], heldPrograms: 5 }],
    },
  ],
  // Fourteen days are all this Grafana keeps, so the servers and most advice stay held for good.
  'fourteen-days-kept': [
    {
      programs: [
        { name: 'checkout', days: 13.9, held: ['few_data'], cpu: [0.2, 0.2], memory: [256, 576, 1024, 1280, 700] },
        { name: 'reports', days: 13.9, held: ['few_data'], cpu: [1, 0.05], memory: [2048, 256, 2048, 2048, 200] },
      ],
      servers: [{ ...TYPE, have: 4, needed: 3, canGo: 1, held: ['few_data', 'programs'], heldPrograms: 2 }],
    },
  ],
  'nothing-to-fix': [
    {
      programs: [{ name: 'gateway', cpu: [0.2, 0.2], memory: [256, 256, 512, 512, 220] }],
      servers: [{ ...TYPE, have: 1, needed: 2, canGo: 0, highest: 6 }],
    },
  ],
  'two-clusters': [
    { cluster: 'staging', programs: ROOMY, servers: [{ ...TYPE, have: 2, needed: 2, canGo: 0 }] },
    { cluster: 'production', programs: RISKY, servers: [{ ...TYPE, have: 3, needed: 3, canGo: 0 }] },
  ],
};
