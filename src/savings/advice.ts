/**
 * What the nightly calculation stored (`telopi_advice_*`), and what may be said
 * from it (PLT-334). It decides nothing anew: how much a program should reserve
 * and how many servers look spare is worked out by the job, once a night. Here is
 * only what the page may show of it, and what it must not.
 */

export const HOUR = 3600;
export const DAY = 24 * HOUR;

export interface Sample {
  metric: Record<string, string>;
  /** [seconds, value] */
  values: Array<[number, string]>;
}

/** Why the job does not stand behind a number yet. */
export type Held = 'few_data' | 'changed' | 'killed' | 'growing' | 'programs';

export interface Program {
  namespace: string;
  kind: string;
  workload: string;
  container: string;
  copies: number;
  /** Days of use looked at, since the last change of its settings. */
  days: number;
  held: Held[];
  /** Cores and bytes for one copy. Undefined: not set, or not known yet. */
  cpu: { now?: number; advised?: number };
  memory: {
    now?: number;
    advised?: number;
    limitNow?: number;
    limitAdvised?: number;
    highest?: number;
    /** The highest without the files it keeps in memory for speed. Undefined when the cluster does not say, or the limit is far. */
    unfreeable?: number;
  };
}

export interface Servers {
  /** Undefined when the cluster does not send it. */
  type?: string;
  /** The cluster sends a word that is no server type, and never will: see NO_TYPES. */
  nameless: boolean;
  region?: string;
  cores: number;
  memoryGib: number;
  held: Held[];
  have: number;
  /** One spare included. */
  needed: number;
  canGo: number;
  heldPrograms: number;
  memoryHave: number;
  memoryHighest: number;
  cpuHave: number;
  /** Cores used at the busiest moment. Undefined when the job did not check the processor: then no server is called spare. */
  cpuHighest?: number;
}

export interface Volume {
  namespace: string;
  name: string;
  storageClass?: string;
  bytes: number;
}

export interface Cluster {
  name: string;
  programs: Program[];
  servers: Servers[];
  volumes: Volume[];
}

export interface Advice {
  /** When it was worked out, in seconds. */
  at: number;
  windowDays: number;
  /** Programs the job left out, as there were too many. */
  leftOut: number;
  clusters: Cluster[];
}

/** What these Kubernetes distributions write where a cloud writes the server's type. Nobody can look up its price. */
const NO_TYPES = ['k3s', 'rke2'];

/** The samples of one night, and of no other: a mix of two nights would be nobody's answer. */
export function readAdvice(samples: Sample[], at: number): Advice {
  type Reading = Cluster & { byKey: Map<string, Program>; byPool: Map<string, Servers> };
  const clusters = new Map<string, Reading>();
  const advice: Advice = { at, windowDays: 28, leftOut: 0, clusters: [] };

  for (const { metric: m, values } of samples) {
    const found = values.find(([t]) => Math.round(t) === at);
    const value = Number(found?.[1]);
    if (!found || !Number.isFinite(value)) {
      continue;
    }
    if (m.__name__ === 'telopi_advice_window_days') {
      advice.windowDays = value;
      continue;
    }
    if (m.__name__ === 'telopi_advice_programs_left_out') {
      advice.leftOut = value;
      continue;
    }
    const name = m.cluster ?? '';
    const cluster: Reading = clusters.get(name) ?? {
      name,
      programs: [],
      servers: [],
      volumes: [],
      byKey: new Map(),
      byPool: new Map(),
    };
    clusters.set(name, cluster);

    if (m.__name__ === 'telopi_advice_unused_volume_bytes') {
      cluster.volumes.push({
        namespace: m.namespace ?? '',
        name: m.persistentvolumeclaim ?? '',
        storageClass: m.storageclass || undefined,
        bytes: value,
      });
    } else if (m.__name__?.startsWith('telopi_advice_servers')) {
      const key = JSON.stringify([m.instance_type, m.region, m.cores, m.memory_gib]);
      const pool: Servers = cluster.byPool.get(key) ?? {
        type: NO_TYPES.includes(m.instance_type) ? undefined : m.instance_type || undefined,
        nameless: NO_TYPES.includes(m.instance_type),
        region: m.region || undefined,
        cores: Number(m.cores),
        memoryGib: Number(m.memory_gib),
        held: [],
        have: 0,
        needed: 0,
        canGo: 0,
        heldPrograms: 0,
        memoryHave: 0,
        memoryHighest: 0,
        cpuHave: 0,
      };
      cluster.byPool.set(key, pool);
      if (m.__name__ === 'telopi_advice_servers_held') {
        pool.held.push(m.reason as Held);
      } else {
        const figures: Record<string, keyof Servers> = {
          have: 'have',
          needed: 'needed',
          can_go: 'canGo',
          held_programs: 'heldPrograms',
          memory_have: 'memoryHave',
          memory_highest: 'memoryHighest',
          cpu_have: 'cpuHave',
          cpu_highest: 'cpuHighest',
        };
        const to = figures[m.figure];
        if (to) {
          Object.assign(pool, { [to]: value });
        }
      }
    } else if (m.__name__?.startsWith('telopi_advice_program')) {
      const key = JSON.stringify([m.namespace, m.kind, m.workload, m.container]);
      const program: Program = cluster.byKey.get(key) ?? {
        namespace: m.namespace ?? '',
        kind: m.kind ?? '',
        workload: m.workload ?? '',
        container: m.container ?? '',
        copies: 1,
        days: 0,
        held: [],
        cpu: {},
        memory: {},
      };
      cluster.byKey.set(key, program);
      switch (m.__name__) {
        case 'telopi_advice_program_copies':
          program.copies = value;
          break;
        case 'telopi_advice_program_days':
          program.days = value;
          break;
        case 'telopi_advice_program_held':
          program.held.push(m.reason as Held);
          break;
        case 'telopi_advice_program':
          if (m.resource === 'cpu') {
            const to = ({ request_now: 'now', request_advised: 'advised' } as const)[m.figure];
            if (to) {
              program.cpu[to] = value;
            }
          } else {
            const to = (
              {
                request_now: 'now',
                request_advised: 'advised',
                limit_now: 'limitNow',
                limit_advised: 'limitAdvised',
                highest_use: 'highest',
                highest_unfreeable: 'unfreeable',
              } as const
            )[m.figure];
            if (to) {
              program.memory[to] = value;
            }
          }
      }
    }
  }
  advice.clusters = [...clusters.values()]
    .map(({ name, volumes, byKey, byPool }) => ({
      name,
      volumes,
      programs: [...byKey.values()],
      servers: [...byPool.values()],
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return advice;
}

/** The part of its limit from which a program is "at its limit". */
const AT_LIMIT = 0.9;

export type RiskKind = 'stopped' | 'at-limit' | 'short';

export interface Risk {
  program: Program;
  kind: RiskKind;
}

/**
 * Programs that may run out of memory, the worst first. Shown also while a
 * number is held: a warning costs nothing if it is early, a saving does.
 */
export function risksOf(programs: Program[]): Risk[] {
  const order: RiskKind[] = ['stopped', 'at-limit', 'short'];
  const missing = ({ memory: m, copies }: Program) =>
    (Math.max(m.advised ?? 0, m.highest ?? 0) - (m.now ?? 0)) * copies;
  return programs
    .flatMap((program): Risk[] => {
      const { now = 0, advised, limitNow, highest = 0, unfreeable = highest } = program.memory;
      if (program.held.includes('killed')) {
        return [{ program, kind: 'stopped' }];
      }
      // Files kept in memory may fill it up to the limit: they are dropped, and nothing is stopped.
      if (limitNow && unfreeable >= AT_LIMIT * limitNow) {
        return [{ program, kind: 'at-limit' }];
      }
      // It used more than it reserves, and not only for a moment.
      return advised !== undefined && advised > now && highest > now ? [{ program, kind: 'short' }] : [];
    })
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || missing(b.program) - missing(a.program));
}

const STEP = 16 * 2 ** 20;

/**
 * The least memory the page may tell someone to reserve: never below what a
 * copy really used at its highest, though the job's number, made for the usual
 * day, can be.
 */
export function safeMemory({ memory: m }: Program): number | undefined {
  return m.advised === undefined || m.highest === undefined
    ? undefined
    : Math.max(m.advised, Math.ceil(m.highest / STEP) * STEP);
}

/** As safeMemory, to go down to: undefined when the limit would not hold what was used either. */
function safeToLower(program: Program): number | undefined {
  const { limitNow, limitAdvised = limitNow, highest = 0 } = program.memory;
  return limitAdvised !== undefined && limitAdvised < highest ? undefined : safeMemory(program);
}

export interface Spare {
  program: Program;
  resource: 'cpu' | 'memory';
  now: number;
  advised: number;
  /** For all copies together. */
  freed: number;
}

/**
 * What programs reserve and do not use, the most first. Only what the job
 * stands behind: advice to lower something from a few days, or after a kill,
 * could make a program run out of memory. Nor for one listed as a risk.
 */
export function sparesOf(programs: Program[]): Spare[] {
  const atRisk = new Set(risksOf(programs).map((r) => r.program));
  const all = programs
    .filter((p) => p.held.length === 0 && !atRisk.has(p))
    .flatMap((program) =>
      (['cpu', 'memory'] as const).flatMap((resource): Spare[] => {
        const { now } = program[resource];
        const advised = resource === 'cpu' ? program.cpu.advised : safeToLower(program);
        return now === undefined || advised === undefined || advised >= now
          ? []
          : [{ program, resource, now, advised, freed: (now - advised) * program.copies }];
      })
    );
  // One core and 4 GiB are about what a server sells together.
  const weight = (s: Spare) => (s.resource === 'cpu' ? s.freed : s.freed / (4 * 2 ** 30));
  return all.sort((a, b) => weight(b) - weight(a));
}

/** Whether the servers that stay hold the busiest hour with 20% free. The job keeps this rule; a page about money checks it again. */
function memoryFits(s: Servers): boolean {
  const stay = s.have - s.canGo;
  return (
    s.held.length === 0 &&
    s.canGo > 0 &&
    stay >= 2 &&
    s.memoryHave > 0 &&
    s.memoryHighest <= 0.8 * (s.memoryHave / s.have) * stay + 1
  );
}

/** Servers that look spare: memory and processor were both checked. Only these get a price. */
export function spareServers(cluster: Cluster): Servers[] {
  return cluster.servers.filter(
    (s) =>
      memoryFits(s) && s.cpuHighest !== undefined && s.cpuHighest <= 0.8 * (s.cpuHave / s.have) * (s.have - s.canGo)
  );
}

/** Servers of which only the memory was checked. The page says that, and never that one is spare. */
export function serversMemoryOnly(cluster: Cluster): Servers[] {
  return cluster.servers.filter((s) => memoryFits(s) && s.cpuHighest === undefined);
}

/** Servers of which the job cannot say yet whether one is spare. */
export function serversTooEarly(cluster: Cluster): Servers[] {
  return cluster.servers.filter((s) => s.held.length > 0);
}

/** Whether there is enough of a program to say that it is not short of memory. */
export const isJudged = (p: Program) => p.memory.advised !== undefined;
