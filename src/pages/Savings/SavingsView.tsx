import React, { SyntheticEvent, ReactNode, useEffect, useId, useRef, useState } from 'react';
import { css, cx } from '@emotion/css';
import { GrafanaTheme2, IconName } from '@grafana/data';
import { config } from '@grafana/runtime';
import { Badge, Button, Combobox, Icon, Input, LinkButton, useStyles2 } from '@grafana/ui';
import { findDataSource } from '../../dataSources';
import {
  Advice,
  Cluster,
  isJudged,
  Program,
  Risk,
  risksOf,
  Servers,
  serversMemoryOnly,
  spareServers,
  Spare,
  sparesOf,
} from '../../savings/advice';
import { isLate, Loaded, loadAdvice, loadPrices, savePrices } from '../../savings/load';
import { NO_PRICES, parsePrice, PriceLine, priceLines, Prices, savingOf, volumeKey } from '../../savings/prices';
import { telopiPanelUrl } from '../../telopiPanel';
import {
  cores,
  count,
  euros,
  freed,
  fromDays,
  gb,
  howWeWorkedItOut,
  limitToSet,
  longDay,
  mb,
  period,
  programName,
  RISK_BADGE,
  riskAdvice,
  savingCard,
  serverFacts,
  serversTitle,
  spareKept,
  AUTOSCALER,
  NOT_CHECKED,
  NOT_LOOKED_AT,
  size,
  where,
  whyRisk,
  whySpare,
  WHEN_NUMBERS_COME,
  workedOut,
} from './words';

const SHOWN = 5;

function Box({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <section className={useStyles2(getStyles).box} aria-label={label}>
      {children}
    </section>
  );
}

function Title({ title, children }: { title: string; children: ReactNode }) {
  const s = useStyles2(getStyles);
  return (
    <div className={s.title}>
      <h2 className={s.h2}>{title}</h2>
      <div className={s.muted}>{children}</div>
    </div>
  );
}

interface MessageProps {
  icon: IconName;
  title: string;
  tone?: 'error' | 'good';
  children: ReactNode;
  action?: ReactNode;
}

function Message({ icon, title, tone, children, action }: MessageProps) {
  const s = useStyles2(getStyles);
  return (
    <Box>
      <div className={s.message} role={tone === 'error' ? 'alert' : undefined}>
        <Icon name={icon} className={cx(s.icon, tone === 'error' && s.bad, tone === 'good' && s.good)} />
        <div>
          <h2 className={cx(s.plain, s.name)}>{title}</h2>
          <div className={s.muted}>{children}</div>
          {action && <div className={s.action}>{action}</div>}
        </div>
      </div>
    </Box>
  );
}

function Loading() {
  const s = useStyles2(getStyles);
  const bar = (width: number, height = 12) => <span className={s.skeleton} style={{ width, height }} />;
  return (
    <div className={s.page} role="status">
      <span className="sr-only">Loading your savings and risks</span>
      <div className={s.numbers}>
        {[140, 90, 160].map((width) => (
          <Box key={width}>
            <div className={s.skeletons}>
              {bar(width)}
              {bar(220, 24)}
              {bar(300)}
            </div>
          </Box>
        ))}
      </div>
      <Box>
        {[210, 160, 230].map((width) => (
          <div key={width} className={cx(s.skeletons, s.line)}>
            {bar(width)}
            {bar(width + 90)}
          </div>
        ))}
      </Box>
    </div>
  );
}

function NumberCard({ label, big, from, children }: { label: string; big: string; from: string; children: ReactNode }) {
  const s = useStyles2(getStyles);
  return (
    <Box label={label}>
      <div className={s.card}>
        <h2 className={cx(s.plain, s.muted)}>{label}</h2>
        <div className={s.big}>{big}</div>
        <div className={s.muted}>{children}</div>
        <div className={s.from}>{from}</div>
      </div>
    </Box>
  );
}

interface RowProps {
  program: Program;
  all: Program[];
  advice: Advice;
  now: string;
  to?: string;
  toLimit?: string;
  badge?: string;
  why: string;
}

function ProgramRow({ program, all, advice, now, to, toLimit, badge, why }: RowProps) {
  const s = useStyles2(getStyles);
  return (
    <li className={cx(s.line, s.row)}>
      <div className={s.cell}>
        <div className={s.name}>{programName(program, all)}</div>
        <div className={s.small}>{where(program)}</div>
      </div>
      <div>
        <span className={s.phoneLabel}>Reserves: </span>
        {now}
      </div>
      <div>
        <span className={s.phoneLabel}>Set it to: </span>
        <span className={to && s.name}>{to ?? 'Too early to say'}</span>
        {toLimit && <div className={s.small}>{toLimit}</div>}
      </div>
      <div className={s.why}>
        {badge && <Badge text={badge} color="red" />}
        <span className={s.muted}>{[why, fromDays(program, advice)].filter(Boolean).join(' ')}</span>
      </div>
    </li>
  );
}

function ProgramList({ title, intro, rows }: { title: string; intro: string; rows: ReactNode[] }) {
  const s = useStyles2(getStyles);
  const [all, setAll] = useState(false);
  const more = rows.length - SHOWN;
  return (
    <Box label={title}>
      <Title title={title}>{intro}</Title>
      <div className={cx(s.row, s.heads)} aria-hidden>
        <span>Program</span>
        <span>Reserves</span>
        <span>Set it to</span>
        <span>Why</span>
      </div>
      <ul className={s.list}>{all ? rows : rows.slice(0, SHOWN)}</ul>
      {more > 0 && (
        <div className={s.foot}>
          <Button
            variant="secondary"
            fill="text"
            className={s.flush}
            icon={all ? 'angle-up' : 'angle-down'}
            onClick={() => setAll(!all)}
          >
            {all ? 'Show fewer' : `Show ${more} more`}
          </Button>
        </div>
      )}
    </Box>
  );
}

const rowKey = (p: Program, more = '') => JSON.stringify([p.namespace, p.kind, p.workload, p.container, more]);

function Risks({ risks, cluster, advice }: { risks: Risk[]; cluster: Cluster; advice: Advice }) {
  return (
    <ProgramList
      title="Fix these first: they could run out of memory"
      intro={`Each needs more memory than it reserves or may use. Memory is per copy. Kubernetes metrics, ${period(advice)}.`}
      rows={risks.map((risk) => {
        const { reserve, limit } = riskAdvice(risk);
        const { now } = risk.program.memory;
        return (
          <ProgramRow
            key={rowKey(risk.program)}
            program={risk.program}
            all={cluster.programs}
            advice={advice}
            now={now ? mb(now) : 'Nothing'}
            to={reserve}
            toLimit={limit}
            badge={RISK_BADGE[risk.kind]}
            why={whyRisk(risk, advice)}
          />
        );
      })}
    />
  );
}

function Spares({ spares, cluster, advice }: { spares: Spare[]; cluster: Cluster; advice: Advice }) {
  return (
    <ProgramList
      title="Reserved but not used"
      intro={`Changing these makes room for other programs. It does not lower your bill today. ${spares.some((x) => x.resource === 'cpu') ? `${AUTOSCALER} ` : ''}Per copy. Kubernetes metrics, ${period(advice)}.`}
      rows={spares.map((spare) => {
        const show = spare.resource === 'cpu' ? cores : mb;
        return (
          <ProgramRow
            key={rowKey(spare.program, spare.resource)}
            program={spare.program}
            all={cluster.programs}
            advice={advice}
            now={show(spare.now)}
            to={show(spare.advised)}
            toLimit={spare.resource === 'memory' ? limitToSet(spare.program.memory) : undefined}
            why={whySpare(spare)}
          />
        );
      })}
    />
  );
}

function SpareServers({ servers, advice, lower }: { servers: Servers; advice: Advice; lower: boolean }) {
  const s = useStyles2(getStyles);
  const title = serversTitle(servers);
  return (
    <Box label={title}>
      <Title title={title}>
        {count(servers.have, 'server')} {servers.type ? `of the type ${servers.type}` : 'of a type we do not know'}
        {servers.region && ` in ${servers.region}`}, {size(servers)} each. Kubernetes metrics, {period(advice)}.
      </Title>
      <dl className={s.facts}>
        {serverFacts(servers).map(([what, value]) => (
          <div key={what}>
            <dt>{what}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className={cx(s.foot, s.muted)}>
        {servers.cpuHighest === undefined ? (
          'So we cannot say whether one is spare.'
        ) : (
          <>
            {spareKept(servers)} {lower && 'First set what your programs reserve as listed below. '}
            Move the programs off one server and wait a day. Remove it only if every program still runs. {NOT_CHECKED}
          </>
        )}
      </div>
    </Box>
  );
}

function Volumes({ cluster, prices, advice }: { cluster: Cluster; prices: Prices; advice: Advice }) {
  const s = useStyles2(getStyles);
  return (
    <Box label="Volumes no program opened">
      <Title title="Volumes no program opened">
        Not in {advice.windowDays} days. A program that is switched off or runs rarely may still need one. Look inside
        before you delete it: it cannot be undone. Some disks stay, and cost money, until you delete them at your
        provider too. Kubernetes metrics, {period(advice)}.
      </Title>
      <ul className={s.list}>
        {cluster.volumes.map((v) => {
          const price = prices.euros[volumeKey(v)];
          return (
            <li key={`${v.namespace}/${v.name}`} className={cx(s.line, s.split)}>
              <div className={s.cell}>
                <div className={s.name}>{v.name}</div>
                <div className={s.small}>{[v.namespace, gb(v.bytes), v.storageClass].filter(Boolean).join(', ')}</div>
              </div>
              <div className={price ? s.name : s.muted}>
                {price ? `${euros((v.bytes / 2 ** 30) * price)} a month` : 'No price yet'}
              </div>
            </li>
          );
        })}
      </ul>
    </Box>
  );
}

function about({ servers, volumes, amount }: PriceLine): string {
  return servers
    ? [
        servers.region ?? 'region not known',
        size(servers),
        `${count(amount, 'server')} ${amount === 1 ? 'looks' : 'look'} spare`,
      ].join(', ')
    : `${count(volumes!.length, 'volume')} no program opened, ${gb(amount * 2 ** 30)}`;
}

const asTyped = (price?: number) => (price === undefined ? '' : String(price));

interface PricesFormProps {
  lines: PriceLine[];
  prices: Prices;
  mayChange: boolean;
  onSave: (changes: Record<string, number | undefined>) => Promise<void>;
}

function PricesForm({ lines, prices, mayChange, onSave }: PricesFormProps) {
  const s = useStyles2(getStyles);
  const id = useId();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [state, setState] = useState<'saving' | 'saved' | 'failed'>();
  const [checked, setChecked] = useState(false);
  const wrong = (key: string) => Number.isNaN(parsePrice(typed[key] ?? ''));

  const save = async (e: SyntheticEvent) => {
    e.preventDefault();
    setChecked(true);
    if (lines.some((l) => wrong(l.key))) {
      return;
    }
    setState('saving');
    try {
      await onSave(Object.fromEntries(Object.entries(typed).map(([key, text]) => [key, parsePrice(text)])));
      setTyped({});
      setState('saved');
    } catch (error) {
      console.error('Savings and risks: could not save the prices:', error);
      setState('failed');
    }
  };

  return (
    <Box label="Your prices">
      <Title title="Your prices">
        {mayChange
          ? 'Type what you pay, without VAT. Discounts count only if you type them in. Everyone in this Grafana sees these prices.'
          : 'What you pay, without VAT. Only owners and admins can change them.'}
      </Title>
      <form onSubmit={save} noValidate>
        {lines.map((line) => {
          const input = `${id}-${line.key}`;
          const bad = checked && wrong(line.key);
          return (
            <div key={line.key} className={cx(s.line, s.split, s.priceLine)}>
              <div className={s.cell}>
                <label htmlFor={input} className={s.name}>
                  {line.name}
                </label>
                <div className={s.small}>{about(line)}</div>
              </div>
              <div>
                <div className={s.price}>
                  <span className={s.muted}>€</span>
                  <Input
                    id={input}
                    width={14}
                    inputMode="decimal"
                    placeholder="0.00"
                    autoComplete="off"
                    disabled={!mayChange}
                    invalid={bad}
                    aria-describedby={bad ? `${input}-wrong` : undefined}
                    value={typed[line.key] ?? asTyped(prices.euros[line.key])}
                    onChange={(e) => {
                      setTyped({ ...typed, [line.key]: e.currentTarget.value });
                      setState(undefined);
                    }}
                  />
                  <span className={cx(s.muted, s.unit)}>
                    {line.kind === 'server' ? 'a server a month' : 'a GB a month'}
                  </span>
                </div>
                {bad && (
                  <div id={`${input}-wrong`} role="alert" className={cx(s.bad, s.wrong)}>
                    Type a number, such as 140 or 35.99.
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div className={cx(s.foot, s.save)}>
          {mayChange && (
            <Button type="submit" variant="secondary" disabled={state === 'saving' || Object.keys(typed).length === 0}>
              {state === 'saving' ? 'Saving' : 'Save prices'}
            </Button>
          )}
          <span className={state === 'failed' ? s.bad : s.small} role="status">
            {state === 'failed'
              ? 'We could not save them. Try again in a moment.'
              : state === 'saved'
                ? 'Saved.'
                : prices.changedAt
                  ? `Last changed${prices.changedBy ? ` by ${prices.changedBy}` : ''} on ${longDay(Date.parse(prices.changedAt) / 1000)}`
                  : 'No prices yet.'}
          </span>
        </div>
      </form>
    </Box>
  );
}

function How({ advice }: { advice: Advice }) {
  const s = useStyles2(getStyles);
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <Box>
      <h2 className={s.plain}>
        <button type="button" className={s.fold} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'angle-down' : 'angle-right'} className={s.icon} />
          <span className={s.name}>How we worked this out</span>
        </button>
      </h2>
      {open && (
        <div id={id} className={s.how}>
          {howWeWorkedItOut(advice).map((text) => (
            <p key={text}>{text}</p>
          ))}
        </div>
      )}
    </Box>
  );
}

/** Said whenever a type is missing, also when no server looks spare: it is why no price is asked for. */
function TypeNotKnown({ servers }: { servers: Servers[] }) {
  if (servers.length === 0) {
    return null;
  }
  return (
    <Message icon="info-circle" title="We do not know the type of your servers">
      So we show no price for {servers.length === 1 && servers[0].have === 1 ? 'it' : 'them'}.{' '}
      {servers.every((x) => x.nameless)
        ? 'Your Kubernetes does not name one.'
        : 'To send the type too, run the step “Install kube-state-metrics” in Connect again.'}
    </Message>
  );
}

export interface ReportProps {
  advice: Advice;
  prices: Prices;
  /** The prices could not be read: no euros then, and no form that would look empty. */
  pricesFailed?: boolean;
  now: number;
  mayChange: boolean;
  onSave: PricesFormProps['onSave'];
}

/** The page once there is a night to show. */
export function SavingsReport({ advice: all, prices, pricesFailed, now, mayChange, onSave }: ReportProps) {
  const s = useStyles2(getStyles);
  const [chosen, setChosen] = useState<string>();
  const [atFirst] = useState(prices);
  const pricesRef = useRef<HTMLDivElement>(null);
  const picker = useId();
  const cluster = all.clusters.find((c) => c.name === chosen) ?? all.clusters[0];
  // Of the one shown only: another may have sent every day.
  const advice: Advice = { ...all, clusters: [cluster] };

  const risks = risksOf(cluster.programs);
  const spares = sparesOf(cluster.programs);
  const saving = savingOf(cluster, prices);
  const card = savingCard({
    cluster,
    saving,
    risks: risks.length,
    advice,
    price: pricesFailed ? 'failed' : mayChange ? 'type' : 'see',
  });
  const lines = priceLines(cluster);
  // By the prices the page opened with, so that the form does not jump away from under the person who saves it.
  const before = savingOf(cluster, atFirst);
  const formOnTop = !before.priced && before.unpriced > 0;
  const judged = cluster.programs.filter(isJudged).length;
  const early = cluster.programs.length - judged;
  const free = freed(spares);
  const settled = cluster.programs.filter((p) => p.held.length === 0).length;
  const from = `Kubernetes metrics, ${period(advice)}`;

  const form = lines.length > 0 && !pricesFailed && (
    <div ref={pricesRef}>
      <PricesForm key={cluster.name} lines={lines} prices={prices} mayChange={mayChange} onSave={onSave} />
    </div>
  );

  return (
    <div className={s.page}>
      <div className={s.top}>
        <div className={s.muted}>
          {cluster.name && all.clusters.length === 1 && `Environment ${cluster.name}. `}
          From the metrics of {period(advice)}, worked out on {workedOut(advice)}.
        </div>
        {all.clusters.length > 1 && (
          <div className={s.picker}>
            <label htmlFor={picker} className={s.muted}>
              Environment
            </label>
            <Combobox
              id={picker}
              width={28}
              options={all.clusters.map((c) => ({ value: c.name, label: c.name || 'Without a name' }))}
              value={cluster.name}
              onChange={({ value }) => setChosen(value)}
            />
          </div>
        )}
      </div>
      {isLate(advice, now) && (
        <Message icon="clock-nine" title={`These numbers are from ${longDay(advice.at)}`}>
          There are no newer ones yet. They are worked out at night, from the Kubernetes metrics you send.
        </Message>
      )}
      <div className={s.numbers}>
        <NumberCard label="You could save" big={card.big} from={card.priced ? `${from}, and your prices` : from}>
          {card.text}
          {card.askPrices && (
            <div className={s.action}>
              <Button
                variant="primary"
                fill="text"
                icon="arrow-down"
                className={s.flush}
                onClick={() => {
                  pricesRef.current?.scrollIntoView({ block: 'start' });
                  pricesRef.current?.querySelector('input')?.focus({ preventScroll: true });
                }}
              >
                Add your prices
              </Button>
            </div>
          )}
        </NumberCard>
        <NumberCard
          label="At risk"
          big={risks.length === 0 && judged === 0 ? 'Too early to say' : count(risks.length, 'program')}
          from={from}
        >
          {risks.length > 0 ? 'They may run out of memory.' : judged > 0 && 'None we checked is short of memory.'}
          {advice.leftOut > 0 &&
            ` ${count(advice.leftOut, 'more program')} ${advice.leftOut === 1 ? 'is' : 'are'} not checked${all.clusters.length > 1 ? ', in all environments together' : ' here'}.`}
          {early > 0 && ` ${count(early, 'program')} ${early === 1 ? 'has' : 'have'} less than 7 days of data.`}
        </NumberCard>
        <NumberCard label="Reserved, not used" big={free ?? (settled > 0 ? 'Nothing' : 'Too early to say')} from={from}>
          {free
            ? 'Room for other programs, not money.'
            : settled > 0
              ? 'We found nothing that is safe to lower.'
              : `We need ${advice.windowDays} days of data in which a program did not change.`}
          {settled > 0 &&
            settled < cluster.programs.length &&
            ` For ${count(cluster.programs.length - settled, 'program')} it is too early to say.`}
        </NumberCard>
      </div>
      {pricesFailed && (
        <Message icon="exclamation-triangle" title="We could not read your prices">
          So this page shows no euros. They are not lost. Try again in a moment.
        </Message>
      )}
      {formOnTop && form}
      {[...spareServers(cluster), ...serversMemoryOnly(cluster)].map((x) => (
        <SpareServers
          key={JSON.stringify([x.type, x.region, x.cores, x.memoryGib])}
          servers={x}
          advice={advice}
          lower={risks.length + spares.length > 0}
        />
      ))}
      {cluster.volumes.length > 0 && <Volumes cluster={cluster} prices={prices} advice={advice} />}
      {risks.length > 0 ? (
        <Risks key={`risks ${cluster.name}`} risks={risks} cluster={cluster} advice={advice} />
      ) : (
        judged > 0 && (
          <Message icon="check" tone="good" title="No program we checked is short of memory">
            {early > 0
              ? `That is ${count(judged, 'program')}. For ${early} more it is too early to say.`
              : `Each stayed within what it reserves today at least 95% of the time, and none ran out of memory with it or came close to its limit. Kubernetes metrics, ${period(advice)}.`}{' '}
            {NOT_LOOKED_AT}
          </Message>
        )
      )}
      {spares.length > 0 && <Spares key={`spares ${cluster.name}`} spares={spares} cluster={cluster} advice={advice} />}
      {!formOnTop && form}
      <TypeNotKnown servers={cluster.servers.filter((x) => !x.type)} />
      <How advice={advice} />
    </div>
  );
}

/** Grafana's own rule for an app's settings: its admins, which owners and admins at Telopi are. */
function mayChangePrices(): boolean {
  const user = config.bootData?.user;
  return user?.orgRole === 'Admin' || user?.isGrafanaAdmin === true;
}

function whoAmI(): string {
  const user = config.bootData?.user;
  return user?.name || user?.login || '';
}

const connect = (
  <LinkButton variant="secondary" href={telopiPanelUrl('connect')} target="_blank" rel="noreferrer">
    Connect a cluster
  </LinkButton>
);

export function SavingsView() {
  const metricsUid = findDataSource('prometheus')?.uid;
  const [result, setResult] = useState<{ loaded: Loaded; now: number } | 'failed'>();
  const [prices, setPrices] = useState<Prices | 'failed'>(NO_PRICES);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!metricsUid) {
      return;
    }
    let live = true;
    const failed = (what: string) => (e: unknown) => {
      // Plain words on the page; the technical detail goes to the browser console only.
      console.error(`Savings and risks, ${what}:`, e);
      return 'failed' as const;
    };
    Promise.all([loadAdvice(metricsUid).catch(failed('the advice')), loadPrices().catch(failed('the prices'))]).then(
      ([loaded, read]) => {
        if (live) {
          setPrices(read);
          setResult(loaded === 'failed' ? loaded : { loaded, now: Date.now() });
        }
      }
    );
    return () => {
      live = false;
    };
  }, [metricsUid, attempt]);

  if (!metricsUid) {
    return (
      <Message icon="question-circle" title="This Grafana has no metrics">
        This page reads your Kubernetes metrics from Mimir. This Grafana is not connected to it, or you are not allowed
        to use it.
      </Message>
    );
  }
  if (result === 'failed') {
    return (
      <Message
        icon="exclamation-triangle"
        tone="error"
        title="We could not load this page"
        action={
          <Button
            variant="secondary"
            onClick={() => {
              setResult(undefined);
              setAttempt(attempt + 1);
            }}
          >
            Try again
          </Button>
        }
      >
        Your data is safe. Try again in a moment.
      </Message>
    );
  }
  if (!result) {
    return <Loading />;
  }
  const { loaded, now } = result;
  if (loaded.state === 'no-kubernetes') {
    return (
      <Message icon="plug" title="No Kubernetes cluster sends data yet" action={connect}>
        Connect one first. {WHEN_NUMBERS_COME}
      </Message>
    );
  }
  if (loaded.state === 'not-yet' || loaded.advice.clusters.length === 0) {
    return (
      <Message icon="clock-nine" title="There are no numbers here yet">
        {WHEN_NUMBERS_COME}
      </Message>
    );
  }
  return (
    <SavingsReport
      advice={loaded.advice}
      now={now}
      prices={prices === 'failed' ? NO_PRICES : prices}
      pricesFailed={prices === 'failed'}
      mayChange={mayChangePrices()}
      onSave={async (changes) => setPrices(await savePrices(changes, whoAmI()))}
    />
  );
}

/* eslint-disable @typescript-eslint/no-deprecated -- xl and sm, the new names, came with Grafana 13.3; this app runs from 13.2 on. */
const getStyles = (theme: GrafanaTheme2) => {
  const wide = theme.breakpoints.up('lg');
  const phone = theme.breakpoints.down('md');
  const border = `1px solid ${theme.colors.border.weak}`;
  const small = { color: theme.colors.text.secondary, fontSize: theme.typography.bodySmall.fontSize };
  return {
    page: css({ display: 'flex', flexDirection: 'column', gap: theme.spacing(2), width: '100%', maxWidth: 1110 }),
    top: css({
      display: 'flex',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: theme.spacing(1.5, 3),
    }),
    picker: css({ display: 'flex', alignItems: 'center', gap: theme.spacing(1) }),
    box: css({
      alignSelf: 'flex-start',
      width: '100%',
      maxWidth: 1110,
      minWidth: 0,
      overflow: 'hidden',
      borderRadius: theme.shape.radius.lg,
      border,
      background: theme.colors.background.primary,
    }),
    numbers: css({
      display: 'grid',
      '> section': { alignSelf: 'stretch' },
      gridTemplateColumns: 'minmax(0, 1fr)',
      gap: theme.spacing(2),
      [wide]: { gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' },
    }),
    card: css({
      display: 'flex',
      flexDirection: 'column',
      gap: theme.spacing(0.75),
      height: '100%',
      padding: theme.spacing(2.5),
      [phone]: { padding: theme.spacing(2) },
    }),
    big: css({ fontSize: theme.typography.h1.fontSize, lineHeight: theme.typography.h1.lineHeight }),
    from: css({ ...small, marginTop: 'auto', paddingTop: theme.spacing(1) }),
    title: css({
      padding: theme.spacing(1.75, 2.5),
      borderBottom: border,
      [phone]: { padding: theme.spacing(1.75, 2) },
    }),
    h2: css({ margin: theme.spacing(0, 0, 0.5), fontSize: theme.typography.h5.fontSize, fontWeight: 500 }),
    plain: css({ margin: 0, font: 'inherit', letterSpacing: 'inherit' }),
    name: css({ fontWeight: theme.typography.fontWeightMedium, overflowWrap: 'anywhere' }),
    muted: css({ color: theme.colors.text.secondary }),
    small: css(small),
    bad: css({ color: theme.colors.error.text }),
    good: css({ color: theme.colors.success.text }),
    cell: css({ minWidth: 0 }),
    list: css({ margin: 0, padding: 0, listStyle: 'none' }),
    line: css({ '&:not(:last-child)': { borderBottom: border } }),
    row: css({
      display: 'grid',
      gap: theme.spacing(1, 3),
      padding: theme.spacing(1.75, 2),
      [wide]: {
        gridTemplateColumns: 'minmax(0, 1.3fr) 110px 140px minmax(0, 1.5fr)',
        alignItems: 'center',
        padding: theme.spacing(1.75, 2.5),
      },
    }),
    heads: css({
      ...small,
      display: 'none',
      borderBottom: border,
      [wide]: { display: 'grid', padding: theme.spacing(1, 2.5) },
    }),
    phoneLabel: css({
      color: theme.colors.text.secondary,
      [wide]: {
        position: 'absolute',
        width: 1,
        height: 1,
        overflow: 'hidden',
        clipPath: 'inset(50%)',
        whiteSpace: 'nowrap',
      },
    }),
    why: css({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: theme.spacing(0.5, 1.5) }),
    foot: css({ padding: theme.spacing(1.5, 2.5), borderTop: border, [phone]: { padding: theme.spacing(1.5, 2) } }),
    split: css({
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: theme.spacing(2),
      padding: theme.spacing(1.75, 2.5),
      [phone]: { padding: theme.spacing(1.75, 2) },
    }),
    priceLine: css({ [phone]: { flexDirection: 'column', alignItems: 'stretch' } }),
    price: css({ display: 'flex', alignItems: 'center', gap: theme.spacing(1) }),
    unit: css({ minWidth: 120 }),
    wrong: css({ marginTop: theme.spacing(0.75) }),
    save: css({ borderTop: 'none', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: theme.spacing(1, 2) }),
    facts: css({
      display: 'grid',
      gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
      gap: theme.spacing(1.5, 4),
      margin: 0,
      padding: theme.spacing(2, 2.5),
      dt: { ...small, fontWeight: 'normal' },
      dd: { margin: 0 },
      [phone]: { padding: theme.spacing(2) },
      [wide]: { gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' },
    }),
    fold: css({
      display: 'flex',
      alignItems: 'flex-start',
      gap: theme.spacing(1.5),
      width: '100%',
      padding: theme.spacing(1.75, 2.5),
      border: 'none',
      background: 'none',
      textAlign: 'left',
      '&:hover': { background: theme.colors.action.hover },
      '&:focus-visible': { outline: `2px solid ${theme.colors.primary.main}`, outlineOffset: -2 },
      [phone]: { padding: theme.spacing(1.75, 2) },
    }),
    how: css({
      display: 'flex',
      flexDirection: 'column',
      gap: theme.spacing(1.5),
      padding: theme.spacing(2, 2.5),
      borderTop: border,
      p: { margin: 0, maxWidth: 720 },
    }),
    icon: css({ flexShrink: 0, marginTop: 3, color: theme.colors.text.secondary }),
    message: css({ display: 'flex', alignItems: 'flex-start', gap: theme.spacing(1.5), padding: theme.spacing(2.5) }),
    action: css({ marginTop: theme.spacing(1.5) }),
    flush: css({ paddingLeft: 0 }),
    skeletons: css({
      display: 'flex',
      flexDirection: 'column',
      gap: theme.spacing(1.25),
      padding: theme.spacing(2, 2.5),
    }),
    skeleton: css({
      display: 'block',
      maxWidth: '100%',
      borderRadius: theme.shape.radius.default,
      background: theme.colors.background.secondary,
    }),
  };
};
