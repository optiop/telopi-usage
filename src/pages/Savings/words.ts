import {
  Advice,
  Cluster,
  DAY,
  Program,
  Risk,
  safeMemory,
  Servers,
  serversMemoryOnly,
  serversTooEarly,
  Spare,
} from '../../savings/advice';
import { Saving } from '../../savings/prices';

/** Everything the page Savings and risks says, in plain words (PLT-331). Design: PLT-334 in Figma. */

const MB = 2 ** 20;
const GB = 2 ** 30;

const plain = (n: number, digits: number) => n.toLocaleString('en-GB', { maximumFractionDigits: digits });

export const count = (n: number, one: string, many = `${one}s`) => `${plain(n, 0)} ${n === 1 ? one : many}`;

/** One program's memory. 1 MB here is Kubernetes' 1Mi. */
export const mb = (bytes: number) => `${plain(bytes / MB, 0)} MB`;
export const gb = (bytes: number) => `${plain(bytes / GB, bytes < 10 * GB ? 1 : 0)} GB`;
export const cores = (n: number) => `${plain(n, n < 1 ? 3 : 1)} ${n === 1 ? 'core' : 'cores'}`;

/** Down, never up: a saving is not made to look bigger than it is. */
export function euros(n: number): string {
  return n > 0 && n < 1 ? 'less than €1' : `€${plain(Math.floor(n + 1e-6), 0)}`;
}

const day = (seconds: number) =>
  new Date(seconds * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
export const longDay = day;

/** The days the numbers are from. Not all of them are there where a Grafana keeps fewer, or the data is new. */
export function period({ at, windowDays, clusters }: Advice): string {
  const missing = clusters.some((c) => c.servers.some((s) => s.held.includes('few_data')));
  return `${day(at - windowDays * DAY)} to ${day(at)}${missing ? ', with days missing' : ''}`;
}

/** Said while there are no numbers. The page cannot see whether the nightly calculation is on, or how long data is kept. */
export const WHEN_NUMBERS_COME =
  'Telopi works the numbers out at night, once this is switched on for your Grafana. The first risks need 7 days of data. Savings need 28 days without a gap, so a Grafana that keeps fewer days shows none.';
export const workedOut = ({ at }: Advice) => `${day(at)} at ${new Date(at * 1000).toISOString().slice(11, 16)} UTC`;

export function programName(p: Program, all: Program[]): string {
  const alone = all.every(
    (o) => o === p || o.workload !== p.workload || o.namespace !== p.namespace || o.kind !== p.kind
  );
  return alone || p.container === p.workload ? p.workload : `${p.workload}, ${p.container}`;
}
export const where = (p: Program) => `${p.namespace}, ${count(p.copies, 'copy', 'copies')}`;

/** Only said when it is less than the whole window. */
export function fromDays({ days }: Program, { windowDays }: Advice): string | undefined {
  if (days >= windowDays - 1) {
    return undefined;
  }
  return `Numbers from the last ${days < 1 ? 'few hours' : days < 2 ? 'day' : count(Math.floor(days), 'day')}.`;
}

export const RISK_BADGE = { stopped: 'Was stopped', 'at-limit': 'At its limit', short: undefined } as const;

export function whyRisk({ program: { memory: m }, kind }: Risk, { windowDays }: Advice): string {
  if (kind === 'stopped') {
    return `Ran out of memory in the last ${windowDays} days.`;
  }
  if (kind === 'at-limit') {
    // Never says that files are left out where the cluster did not tell.
    const files = m.unfreeable === undefined ? ', files kept for speed included' : '';
    return `Used up to ${mb(m.unfreeable ?? m.highest ?? 0)} of the ${mb(m.limitNow!)} it may use${files}.`;
  }
  return `Used up to ${mb(m.highest ?? 0)}.`;
}

/**
 * Never lower than today's, or than what we say to reserve: Kubernetes refuses
 * that. None where there is none today: a new limit could stop a program that
 * runs well.
 */
export function limitToSet({ limitNow, limitAdvised = 0 }: Program['memory'], reserve = 0): string | undefined {
  return limitNow ? `limit ${mb(Math.max(limitAdvised, limitNow, reserve))}` : undefined;
}

/** What to set. A program at risk is never told to reserve less, nor less than it used at its highest. */
export function riskAdvice({ program }: Risk): { reserve?: string; limit?: string } {
  const safe = safeMemory(program);
  if (safe === undefined) {
    return {};
  }
  const reserve = Math.max(safe, program.memory.now ?? 0);
  return { reserve: mb(reserve), limit: limitToSet(program.memory, reserve) };
}

export function whySpare({ resource, program }: Spare): string {
  return resource === 'cpu' ? 'Needed less than this 95% of the time.' : `Used ${mb(program.memory.highest!)} at most.`;
}

export function freed(spares: Spare[]): string | undefined {
  const sum = (r: Spare['resource']) => spares.filter((s) => s.resource === r).reduce((n, s) => n + s.freed, 0);
  const [cpu, memory] = [sum('cpu'), sum('memory')];
  const parts = [
    cpu > 0 && cores(Number(cpu.toFixed(cpu < 1 ? 3 : 1))),
    memory > 0 && (memory < GB ? mb(memory) : gb(memory)),
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : undefined;
}

export const size = (s: Servers) => `${count(s.cores, 'core')} and ${plain(s.memoryGib, 0)} GB`;

export interface Card {
  big: string;
  text: string;
  /** Nothing has a price yet, and typing one in would show euros. */
  askPrices?: boolean;
  /** The sum uses the customer's prices. */
  priced?: boolean;
}

function whyTooEarly(cluster: Cluster, servers: Servers[], { windowDays }: Advice): string {
  // Not the job's held_programs, which counts every copy.
  const programs = cluster.programs.filter((p) => p.held.length > 0).length;
  const few = servers.some((s) => s.held.includes('few_data'));
  const why = [
    few && `Savings need ${windowDays} days of data without a gap. A Grafana that keeps fewer days does not get there.`,
    programs > 0 &&
      `Of ${count(programs, 'program')} we cannot say yet what ${programs === 1 ? 'it needs' : 'they need'}: too few days of data, a changed reservation, growing memory, or out of memory.`,
  ]
    .filter(Boolean)
    .join(' ');
  // A pod too young to be listed holds its servers back too.
  return why || 'Something on these servers has too few days of data.';
}

interface CardProps {
  cluster: Cluster;
  saving: Saving;
  risks: number;
  advice: Advice;
  /** What this person can do about prices: type them in, only see them, or nothing as they could not be read. */
  price: 'type' | 'see' | 'failed';
}

export function savingCard({ cluster, saving, risks, advice, price }: CardProps): Card {
  const early = serversTooEarly(cluster);
  const have = cluster.servers.reduce((n, s) => n + s.have, 0);

  if (saving.servers + saving.volumes === 0) {
    if (cluster.servers.length === 0) {
      return { big: 'Too early to say', text: 'We do not see the servers of this cluster yet.' };
    }
    if (early.length > 0) {
      return { big: 'Too early to say', text: whyTooEarly(cluster, early, advice) };
    }
    if (serversMemoryOnly(cluster).length > 0) {
      return { big: 'Not known yet', text: 'For your servers we checked memory, but not the processor.' };
    }
    const all = have === 1 ? 'You have one server.' : `We found none of your ${have} servers to be spare.`;
    return { big: '€0 a month', text: risks > 0 ? `${all} Fix the programs below first.` : all };
  }

  const what = [
    saving.servers > 0 && count(saving.servers, 'server'),
    saving.volumes > 0 && count(saving.volumes, 'volume'),
  ].filter(Boolean);
  const more = [
    saving.untyped > 0 &&
      `${count(saving.untyped, 'server')} without a price, as we do not know ${saving.untyped === 1 ? 'its' : 'their'} type.`,
    early.length > 0 &&
      `For ${count(
        early.reduce((n, s) => n + s.have, 0),
        'server'
      )} it is too early to say.`,
    serversMemoryOnly(cluster).length > 0 &&
      `For ${saving.servers > 0 ? 'other' : 'your'} servers we checked memory, but not the processor.`,
  ].filter(Boolean);

  if (!saving.priced) {
    const ask = saving.unpriced > 0 && price === 'type';
    return {
      big: what.join(', '),
      text: [
        ask && 'Type in what you pay, and we show it in euros.',
        saving.unpriced > 0 && price === 'see' && 'There is no price to show yet.',
        ...more,
      ]
        .filter(Boolean)
        .join(' '),
      askPrices: ask,
    };
  }
  const parts = [
    saving.serverEuros > 0 &&
      `${saving.servers - saving.untyped} of your ${have} servers ${saving.servers - saving.untyped === 1 ? 'looks' : 'look'} spare: ${euros(saving.serverEuros)}.`,
    saving.serverEuros > 0 && 'One more is already kept in reserve.',
    saving.volumeEuros > 0 && `${count(saving.volumes, 'volume')} no program opened: ${euros(saving.volumeEuros)}.`,
    saving.unpriced > 0 && 'Some prices are missing below and are not in this sum.',
    ...more,
    'You save it only after the steps below.',
    // The page does not see contracts, and a server paid for a year costs the same without it.
    'If you have a contract, only once it ends.',
  ];
  // The sum of the parts as they are shown, so that it adds up for whoever checks.
  const whole = Math.floor(saving.serverEuros + 1e-6) + Math.floor(saving.volumeEuros + 1e-6);
  return {
    big: `Up to ${euros(whole || saving.serverEuros + saving.volumeEuros)} a month`,
    text: parts.filter(Boolean).join(' '),
    priced: true,
  };
}

/** The numbers behind "1 server looks spare", or behind what was checked of it. */
export function serverFacts(s: Servers): Array<[string, string]> {
  const stay = s.have - s.canGo;
  const left = count(stay, 'server');
  return [
    ['You have', count(s.have, 'server')],
    ['Memory, busiest hour', `${gb(s.memoryHighest)} used, ${left} have ${gb((s.memoryHave / s.have) * stay)}`],
    [
      'Processor, busiest moment',
      s.cpuHighest === undefined
        ? 'Not checked'
        : `${cores(s.cpuHighest)} used, ${left} have ${cores((s.cpuHave / s.have) * stay)}`,
    ],
  ];
}

export const serversTitle = (s: Servers) =>
  s.cpuHighest === undefined
    ? 'We checked only the memory of your servers'
    : `${count(s.canGo, 'server')} ${s.canGo === 1 ? 'looks' : 'look'} spare`;

/** Else people keep a second one back themselves. */
export const spareKept = (s: Servers) =>
  `The ${count(s.have - s.canGo, 'server')} that stay already include one in reserve.`;

/** What the numbers cannot see, said next to them and not only under "How we worked this out". */
export const NOT_CHECKED =
  'We cannot see everything. Do not remove a server that runs Kubernetes itself, or one with a program tied to it, by a disk on that server or by a rule. Programs that send us no metrics are not counted. A server added for an update, or by an autoscaler, goes by itself.';

/** Said where a lower CPU number is advised. */
export const AUTOSCALER =
  'If a program gets more copies by its CPU use, a lower number starts more of them: change that rule too.';

export const NOT_LOOKED_AT = 'Jobs, and programs with no copy running at night, are not checked.';

export function howWeWorkedItOut(advice: Advice): string[] {
  const { windowDays, leftOut } = advice;
  return [
    `Every number comes from the metrics your Kubernetes cluster sent to Telopi from ${period(advice)}. Euros are those numbers times the prices you typed in. Telopi does not know what you pay.`,
    `We compared what each program reserves with what it used in those ${windowDays} days, plus 15% to spare. A program that changed what it reserves counts from that day on, and gets advice after 7 days.`,
    'We never advise less memory than a program used at its highest. While a program has too few days, ran out of memory or keeps growing, we do not list it as “reserved but not used”.',
    'Programs keep files in memory for speed. A server drops those before it stops a program. Where your cluster says how much that is, we leave it out when we compare with the limit. Where it does not, a program can look closer to its limit than it is.',
    'We count money only for a whole server or volume. A server looks spare when the others hold the memory of the busiest hour and the processor use of the busiest moment, each with 20% free, and one more stays in reserve. We look at the processor every half hour, so we can miss a shorter peak. Where the processor was not checked, we call no server spare.',
    NOT_CHECKED,
    NOT_LOOKED_AT,
    'We do not see your contracts. If you pay for a server for a year, you may save nothing until it ends.',
    'Memory is counted as Kubernetes does: 1 MB here is 1 Mi there.',
    ...(leftOut > 0
      ? [`You have many programs. ${count(leftOut, 'program')} ${leftOut === 1 ? 'is' : 'are'} not on this page.`]
      : []),
    'Telopi only gives advice. It changes nothing in your cluster.',
  ];
}
