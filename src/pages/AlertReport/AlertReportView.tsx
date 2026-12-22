import React, { ReactNode, useEffect, useId, useState } from 'react';
import { css, cx } from '@emotion/css';
import { GrafanaTheme2, IconName, locationUtil } from '@grafana/data';
import { Badge, BadgeColor, Button, Icon, LinkButton, TextLink, useStyles2 } from '@grafana/ui';
import { DAY, Grade, RULES } from '../../alertReport/grade';
import { AlertReport, loadAlertReport } from '../../alertReport/load';
import { ReportRow } from '../../alertReport/report';
import { findDataSource, otherAlertSources } from '../../dataSources';
import { facts, FOLDED, KEPT, keptAs, NEED_A_LOOK, reason, ruleUrl, WORDS } from './words';

const HELP = 'https://github.com/optiop/telopi-usage#what-a-self-hosted-grafana-needs';

const LOOKS: Record<Grade, { color: BadgeColor; icon: IconName }> = {
  'cannot-fire': { color: 'red', icon: 'times-circle' },
  'left-on': { color: 'orange', icon: 'exclamation-triangle' },
  'on-and-off': { color: 'orange', icon: 'exclamation-triangle' },
  'too-noisy': { color: 'orange', icon: 'exclamation-triangle' },
  healthy: { color: 'green', icon: 'check-circle' },
  quiet: { color: 'darkgrey', icon: 'question-circle' },
  'not-in-use': { color: 'darkgrey', icon: 'question-circle' },
  'too-early': { color: 'darkgrey', icon: 'clock-nine' },
  'no-history': { color: 'darkgrey', icon: 'question-circle' },
};

function GradeBadge({ grade }: { grade: Grade }) {
  return <Badge text={WORDS[grade].name} {...LOOKS[grade]} />;
}

function Box({ children }: { children: ReactNode }) {
  return <div className={useStyles2(getStyles).box}>{children}</div>;
}

/** A line that opens what is below it. */
function Fold({ head, children, className }: { head: ReactNode; children: () => ReactNode; className?: string }) {
  const s = useStyles2(getStyles);
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={cx(s.fold, className)}>
      <h3 className={s.heading}>
        <button type="button" className={s.head} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          <Icon name={open ? 'angle-down' : 'angle-right'} className={s.chevron} />
          <span className={s.headText}>{head}</span>
        </button>
      </h3>
      {open && <div id={id}>{children()}</div>}
    </div>
  );
}

function AlertRow({ row, sourceName }: { row: ReportRow; sourceName: string }) {
  const s = useStyles2(getStyles);
  const numbers = facts(row);
  return (
    <Fold
      head={
        <>
          <span className={s.title}>
            <span className={s.name}>{row.name}</span>
            {row.apart && <span className={s.muted}>{row.apart}</span>}
            <GradeBadge grade={row.grade} />
          </span>
          <span className={s.reason}>{reason(row)}</span>
        </>
      }
    >
      {() => (
        <div className={s.detail}>
          {numbers.length > 0 && (
            <dl className={s.facts}>
              {numbers.map(([what, value]) => (
                <div key={what}>
                  <dt>{what}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          <TextLink href={locationUtil.assureBaseUrl(ruleUrl(row, sourceName))} inline={false} icon="arrow-right">
            Open the alert rule
          </TextLink>
        </div>
      )}
    </Fold>
  );
}

interface MessageProps {
  icon: IconName;
  title: string;
  tone?: 'error';
  children: ReactNode;
  action?: ReactNode;
}

function Message({ icon, title, tone, children, action }: MessageProps) {
  const s = useStyles2(getStyles);
  return (
    <Box>
      <div className={s.message} role={tone === 'error' ? 'alert' : undefined}>
        <Icon name={icon} className={tone === 'error' ? s.error : s.chevron} />
        <div>
          <h3 className={cx(s.heading, s.name)}>{title}</h3>
          <div className={s.reason}>{children}</div>
          {action && <div className={s.action}>{action}</div>}
        </div>
      </div>
    </Box>
  );
}

function Loading() {
  const s = useStyles2(getStyles);
  return (
    <div className={s.page} role="status">
      <span className="sr-only">Working out your report</span>
      <Box>
        <div className={s.skeletons}>
          <span className={s.skeleton} style={{ width: 260, height: 24 }} />
          <span className={s.skeleton} style={{ width: 320 }} />
        </div>
      </Box>
      <Box>
        {[210, 160, 230, 200, 190].map((width) => (
          <div key={width} className={cx(s.skeletons, s.fold)}>
            <span className={s.skeleton} style={{ width }} />
            <span className={s.skeleton} style={{ width: width + 90 }} />
          </div>
        ))}
      </Box>
    </div>
  );
}

function Words() {
  const s = useStyles2(getStyles);
  return (
    <Box>
      <Fold head={<span className={s.name}>What the words mean</span>}>
        {() => (
          <dl className={s.words}>
            {[...NEED_A_LOOK, ...FOLDED].map((grade) => (
              <div key={grade}>
                <dt>
                  <GradeBadge grade={grade} />
                </dt>
                <dd>{WORDS[grade].means}</dd>
              </div>
            ))}
          </dl>
        )}
      </Fold>
    </Box>
  );
}

const howTo = (
  <TextLink href={HELP} external>
    How to turn it on
  </TextLink>
);

/** What stands in the way of a whole report, said once and with a way out. */
function Notes({ unread, names, elsewhere }: { unread: string[]; names: Names; elsewhere: string[] }) {
  return (
    <>
      {unread.length > 0 && (
        <Message icon="exclamation-triangle" title="Some alerts are missing here">
          We could not read the alert rules in {unread.map(names).join(' and ')}. You may not be allowed to see them, or
          it does not answer.
        </Message>
      )}
      {elsewhere.length > 0 && (
        <Message icon="info-circle" title="Not every place is in this report">
          Alert rules kept in {elsewhere.join(' and ')} are not looked at.
        </Message>
      )}
    </>
  );
}

/** Why some alerts have no grade, and only the settings that would give these one. */
function WhyNoGrade({ rows }: { rows: ReportRow[] }) {
  const s = useStyles2(getStyles);
  const kinds = new Set(rows.map(keptAs));
  return (
    <div className={s.why}>
      <p>
        Nothing keeps a record of when these alerts fire, so we cannot grade them. They still run and still reach you.
      </p>
      <p>To get a grade, ask the person who runs your Grafana to turn on a record:</p>
      {(['logs', 'grafana', 'elsewhere'] as const)
        .filter((kind) => kinds.has(kind))
        .map((kind) => (
          <div key={kind}>
            <h4 className={cx(s.heading, s.name)}>{KEPT[kind].title}</h4>
            <div className={s.muted}>{KEPT[kind].todo}</div>
            <div className={s.setting}>{KEPT[kind].setting}</div>
          </div>
        ))}
      <p className={s.small}>
        A full grade needs 14 days of that record.
        {!rows.some((r) => r.evidence.onNow) && ' If it is on already, these alerts have not fired since.'}
      </p>
    </div>
  );
}

type Names = (source: string) => string;

/** The report itself, or why there is none yet. */
export function Report({
  report,
  names,
  now,
  elsewhere = [],
}: {
  report: AlertReport;
  names: Names;
  now: number;
  /** Names of data sources that can keep alert rules and are not read. */
  elsewhere?: string[];
}) {
  const s = useStyles2(getStyles);
  const { rows, unread, historyDays } = report;
  const of = (grade: Grade) => rows.filter((r) => r.grade === grade);
  const needALook = rows.filter((r) => NEED_A_LOOK.includes(r.grade));
  const judged = rows.length - of('no-history').length - of('too-early').length - of('not-in-use').length;

  if (rows.length === 0 && unread.length === 0 && elsewhere.length === 0) {
    return (
      <Message
        icon="bell"
        title="You have no alert rules yet"
        action={
          <LinkButton variant="secondary" icon="plus" href={locationUtil.assureBaseUrl('/alerting/new')}>
            New alert rule
          </LinkButton>
        }
      >
        The report starts once you have rules and 14 days of alerts.
      </Message>
    );
  }
  // Nothing to judge by yet, so numbers such as "0 of 45 need a look" would be a promise nobody checked.
  const nothingJudged = judged === 0 && rows.length > 0;
  const early = of('too-early');
  const starts = now + (RULES.enoughHistoryDays - Math.max(0, ...early.map((r) => r.historyDays))) * DAY * 1000;

  return (
    <div className={s.page}>
      {nothingJudged && early.length > 0 && (
        <Message icon="clock-nine" title="Too early to say">
          The report needs 14 days of alerts first. That is on{' '}
          {new Date(starts).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}, if your Grafana keeps them
          that long.
        </Message>
      )}
      {nothingJudged && early.length === 0 && of('no-history').length > 0 && (
        <Message icon="question-circle" title="There is no alert history here" action={howTo}>
          The report reads which alerts fired, and when, and we found no record of it. Ask the person who runs your
          Grafana whether it is kept.
        </Message>
      )}
      {!nothingJudged && rows.length > 0 && (
        <Box>
          <div className={s.summary}>
            <h2 className={cx(s.heading, s.big)}>{headline(needALook.length, rows.length)}</h2>
            <div className={s.reason}>
              Worked out when you opened this page, today at {new Date(now).toISOString().slice(11, 16)} UTC.
              {historyDays < RULES.windowDays - 1 && ` ${historyKept(historyDays)}`}
            </div>
          </div>
        </Box>
      )}
      {needALook.length > 0 && (
        <Box>
          {needALook.map((row) => (
            <AlertRow key={rowKey(row)} row={row} sourceName={names(row.source)} />
          ))}
        </Box>
      )}
      {(unread.length > 0 || elsewhere.length > 0) && <Notes unread={unread} names={names} elsewhere={elsewhere} />}
      {rows.length > needALook.length && (
        <Box>
          {FOLDED.filter((grade) => of(grade).length > 0).map((grade) => (
            <Fold
              key={grade}
              head={
                <span className={s.group}>
                  <span className={s.name}>
                    {WORDS[grade].name}, {of(grade).length}
                  </span>
                  <span className={s.muted}>{WORDS[grade].group}</span>
                </span>
              }
            >
              {() => (
                <>
                  {grade === 'no-history' && <WhyNoGrade rows={of(grade)} />}
                  <div className={s.inner}>
                    {of(grade).map((row) => (
                      <AlertRow key={rowKey(row)} row={row} sourceName={names(row.source)} />
                    ))}
                  </div>
                </>
              )}
            </Fold>
          ))}
        </Box>
      )}
      {rows.length > 0 && <Words />}
    </div>
  );
}

const rowKey = (r: ReportRow) => JSON.stringify([r.source, r.folder, r.group, r.uid, r.name, r.apart]);

function historyKept(days: number): string {
  const whole = Math.floor(days);
  return whole === 0
    ? 'There is less than one day of alert history so far.'
    : `There is alert history for ${whole} of the last ${RULES.windowDays} days.`;
}

function headline(needALook: number, all: number): string {
  if (needALook === 0) {
    return all === 1 ? 'Your alert does not need a look' : `None of your ${all} alerts needs a look`;
  }
  return `${needALook} of ${all} ${all === 1 ? 'alert' : 'alerts'} ${needALook === 1 ? 'needs' : 'need'} a look`;
}

export function AlertReportView() {
  const metrics = findDataSource('prometheus');
  const logs = findDataSource('loki');
  const [result, setResult] = useState<{ report: AlertReport; now: number } | 'failed'>();
  const [attempt, setAttempt] = useState(0);
  const metricsUid = metrics?.uid;
  const logsUid = logs?.uid;

  useEffect(() => {
    if (!metricsUid) {
      return;
    }
    let live = true;
    loadAlertReport({ metrics: metricsUid, logs: logsUid }).then(
      (report) => live && setResult({ report, now: Date.now() }),
      (e) => {
        // Plain words on the page; the technical detail goes to the browser console only.
        console.error('Alert report:', e);
        if (live) {
          setResult('failed');
        }
      }
    );
    return () => {
      live = false;
    };
  }, [metricsUid, logsUid, attempt]);

  if (!metrics) {
    return (
      <Message icon="question-circle" title="This Grafana keeps no alert history" action={howTo}>
        The report reads which alerts fired, and when, from Prometheus or Mimir. This Grafana is not connected to
        either, or you are not allowed to use it.
      </Message>
    );
  }
  if (result === 'failed') {
    return (
      <Message
        icon="exclamation-triangle"
        tone="error"
        title="We could not load your report"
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
        Your alerts still run and still reach you. Try again in a moment.
      </Message>
    );
  }
  if (!result) {
    return <Loading />;
  }
  const names: Names = (source) =>
    source === metrics.uid ? metrics.name : source === logs?.uid ? logs.name : 'Grafana';
  return <Report {...result} names={names} elsewhere={otherAlertSources([metrics.uid, logs?.uid])} />;
}

/* eslint-disable @typescript-eslint/no-deprecated -- xl and sm, the new names, came with Grafana 13.3; this app runs from 13.2 on. */
const getStyles = (theme: GrafanaTheme2) => ({
  page: css({ display: 'flex', flexDirection: 'column', gap: theme.spacing(2), width: '100%', maxWidth: 1110 }),
  box: css({
    alignSelf: 'flex-start',
    width: '100%',
    maxWidth: 1110,
    overflow: 'hidden',
    borderRadius: theme.shape.radius.lg,
    border: `1px solid ${theme.colors.border.weak}`,
    background: theme.colors.background.primary,
  }),
  summary: css({ padding: theme.spacing(2.5) }),
  heading: css({ margin: 0, font: 'inherit', letterSpacing: 'inherit' }),
  big: css({ fontSize: theme.typography.h1.fontSize, lineHeight: theme.typography.h1.lineHeight }),
  fold: css({ '&:not(:last-child)': { borderBottom: `1px solid ${theme.colors.border.weak}` } }),
  head: css({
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
    [theme.breakpoints.down('md')]: { padding: theme.spacing(1.75, 2) },
  }),
  headText: css({ flex: 1, minWidth: 0 }),
  chevron: css({ flexShrink: 0, marginTop: 3, color: theme.colors.text.secondary }),
  error: css({ flexShrink: 0, marginTop: 3, color: theme.colors.error.text }),
  title: css({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: theme.spacing(0.5, 1.5) }),
  name: css({ fontWeight: theme.typography.fontWeightMedium, overflowWrap: 'anywhere' }),
  group: css({ display: 'flex', flexWrap: 'wrap', gap: theme.spacing(0, 1.5) }),
  muted: css({ color: theme.colors.text.secondary }),
  reason: css({ display: 'block', marginTop: theme.spacing(0.5), color: theme.colors.text.secondary }),
  detail: css({
    padding: theme.spacing(0, 2.5, 2, 6),
    [theme.breakpoints.down('md')]: { padding: theme.spacing(0, 2, 2, 5.5) },
  }),
  facts: css({
    display: 'grid',
    gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
    gap: theme.spacing(1.5, 4),
    margin: theme.spacing(0, 0, 1.5),
    padding: theme.spacing(2),
    borderRadius: theme.shape.radius.default,
    marginTop: theme.spacing(0.5),
    background: theme.colors.background.secondary,
    dt: { color: theme.colors.text.secondary, fontSize: theme.typography.bodySmall.fontSize, fontWeight: 'normal' },
    dd: { margin: 0, overflowWrap: 'anywhere' },
    [theme.breakpoints.down('md')]: { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' },
  }),
  why: css({
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(2),
    padding: theme.spacing(2, 2.5),
    borderTop: `1px solid ${theme.colors.border.weak}`,
    p: { margin: 0 },
  }),
  setting: css({
    marginTop: theme.spacing(0.5),
    fontFamily: theme.typography.fontFamilyMonospace,
    fontSize: 13,
    overflowWrap: 'anywhere',
  }),
  small: css({ color: theme.colors.text.secondary, fontSize: theme.typography.bodySmall.fontSize }),
  inner: css({
    paddingLeft: theme.spacing(3.5),
    borderTop: `1px solid ${theme.colors.border.weak}`,
    background: theme.colors.background.secondary,
    dl: { background: theme.colors.background.primary },
  }),
  words: css({
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(1.5),
    margin: 0,
    padding: theme.spacing(2, 2.5),
    borderTop: `1px solid ${theme.colors.border.weak}`,
    '> div': {
      display: 'grid',
      gridTemplateColumns: '150px minmax(0, 1fr)',
      gap: theme.spacing(0.5, 3),
      alignItems: 'center',
      [theme.breakpoints.down('sm')]: { gridTemplateColumns: 'minmax(0, 1fr)' },
    },
    dd: { margin: 0 },
  }),
  message: css({ display: 'flex', alignItems: 'flex-start', gap: theme.spacing(1.5), padding: theme.spacing(2.5) }),
  action: css({ marginTop: theme.spacing(2) }),
  skeletons: css({
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(1.25),
    padding: theme.spacing(2, 2.5),
  }),
  skeleton: css({
    display: 'block',
    height: 12,
    maxWidth: '100%',
    borderRadius: theme.shape.radius.default,
    background: theme.colors.background.secondary,
  }),
});
