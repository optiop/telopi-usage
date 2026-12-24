import React, { useEffect, useState } from 'react';
import { css } from '@emotion/css';
import { GrafanaTheme2, locationUtil } from '@grafana/data';
import {
  Alert,
  IconButton,
  LinkButton,
  LoadingPlaceholder,
  RadioButtonGroup,
  Stack,
  Text,
  useStyles2,
} from '@grafana/ui';
import { LabelNamesResponse, LabelValuesResponse, metricSelector, share, topLabels, topValues } from './api';
import { findDataSource } from '../../dataSources';
import { exploreUrl } from '../../explore';
import { telopiPanelUrl } from '../../telopiPanel';

const LIMITS = [10, 20, 50].map((n) => ({ label: `Top ${n}`, value: n }));

const fmt = (n: number) => n.toLocaleString();
const pct = (x: number) => `${(x * 100).toFixed(x < 0.01 ? 2 : 1)}%`;

/** Always the same plain words on screen; the technical detail goes to the browser console only. */
function errorText(e: unknown): string {
  console.error('Telopi AI usage:', e);
  return 'We could not get your usage numbers just now. Please try again in a minute. If it keeps happening, tell your Telopi contact.';
}

function Bar({ value }: { value: number }) {
  const s = useStyles2(getStyles);
  return (
    <div className={s.bar} title={pct(value)}>
      <div className={s.barFill} style={{ width: `${Math.max(value * 100, 0.5)}%` }} />
    </div>
  );
}

/** The tags behind one measurement's data streams, loaded when its row is opened. */
function MetricLabels({ uid, metric, series }: { uid: string; metric: string; series: number }) {
  const s = useStyles2(getStyles);
  const [data, setData] = useState<LabelNamesResponse>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    let live = true;
    topLabels(uid, 10, metricSelector(metric)).then(
      (d) => live && setData(d),
      (e) => live && setError(errorText(e))
    );
    return () => {
      live = false;
    };
  }, [uid, metric]);
  if (error) {
    return (
      <Alert severity="warning" title="Could not load its tags">
        {error}
      </Alert>
    );
  }
  if (!data) {
    return <LoadingPlaceholder text="Loading its tags…" />;
  }
  const labels = data.cardinality.filter((l) => l.label_name !== '__name__');
  return (
    <div className={s.detail}>
      <Text variant="bodySmall" color="secondary">
        {fmt(series)} data streams. The tags with the most different values multiply them. If you want to send less,
        look at these tags first.
      </Text>
      <table className={s.table}>
        <thead>
          <tr>
            <th>Tag</th>
            <th className={s.num}>How many different ones</th>
          </tr>
        </thead>
        <tbody>
          {labels.map((l) => (
            <tr key={l.label_name}>
              <td className={s.mono}>{l.label_name}</td>
              <td className={s.num}>{fmt(l.label_values_count)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The way to the rest: this page reads only the metrics, and does not know the plan, or whether there is one. */
function PlanLink() {
  return (
    <Stack alignItems="center" wrap="wrap">
      <Text color="secondary">Logs, traces and AI units are not on this page.</Text>
      <LinkButton
        size="sm"
        variant="secondary"
        icon="external-link-alt"
        href={telopiPanelUrl('usage')}
        target="_blank"
        rel="noreferrer"
        aria-label="See all you have used (opens in a new tab)"
      >
        See all you have used
      </LinkButton>
    </Stack>
  );
}

/** In place of zeros and empty tables: a new Grafana, or one whose data has stopped. */
function NothingArrives() {
  return (
    <Alert severity="info" title="No measurements arrive right now">
      <p>
        This page fills once something sends measurements to this Grafana. If something did before, check that it still
        runs.
      </p>
      <LinkButton
        size="sm"
        variant="secondary"
        icon="external-link-alt"
        href={telopiPanelUrl('connect')}
        target="_blank"
        rel="noreferrer"
        aria-label="See how to send data (opens in a new tab)"
      >
        See how to send data
      </LinkButton>
    </Alert>
  );
}

export function UsageView() {
  const s = useStyles2(getStyles);
  const ds = findDataSource('prometheus');
  const [limit, setLimit] = useState(20);
  const [metrics, setMetrics] = useState<LabelValuesResponse>();
  const [labels, setLabels] = useState<LabelNamesResponse>();
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<string>();
  const [loading, setLoading] = useState(true);

  const [reload, setReload] = useState(0);
  const uid = ds?.uid;

  useEffect(() => {
    if (!uid) {
      return;
    }
    let live = true;
    Promise.all([topValues(uid, '__name__', limit), topLabels(uid, limit)])
      .then(([m, l]) => {
        if (live) {
          setMetrics(m);
          setLabels(l);
          setError(undefined);
        }
      })
      .catch((e) => {
        if (live) {
          setMetrics(undefined);
          setLabels(undefined);
          setError(errorText(e));
        }
      })
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [uid, limit, reload]);

  const load = () => {
    setLoading(true);
    setReload((n) => n + 1);
  };

  if (!ds) {
    return (
      <div className={s.page}>
        <Alert title="Nothing to show yet">This Grafana has no place to read your numbers from yet.</Alert>
        <PlanLink />
      </div>
    );
  }

  const total = metrics?.series_count_total ?? 0;
  const names = metrics?.labels[0];

  return (
    <div className={s.page}>
      <Stack justifyContent="space-between" alignItems="center" wrap="wrap">
        <Text color="secondary">
          How much data arrives right now, for this Grafana only. A data stream is one thing being measured, such as the
          memory of one server. Plans call them active series, and count your highest day of the billing month, up to
          yesterday, so that number can be higher or lower than the one here. If you send more than your limit, the rest
          is refused and not counted here. If you want to send less, start with the biggest items below.
        </Text>
        <Stack gap={1}>
          <RadioButtonGroup
            options={LIMITS}
            value={limit}
            onChange={(n) => {
              setLoading(true);
              setLimit(n);
            }}
            size="sm"
          />
          <IconButton name="sync" tooltip="Refresh" onClick={load} />
        </Stack>
      </Stack>

      <PlanLink />

      {error && (
        <Alert severity="error" title="Could not load your usage">
          {error}
        </Alert>
      )}

      {loading && !metrics && <LoadingPlaceholder text="Counting your data…" />}

      {metrics && total === 0 && <NothingArrives />}

      {metrics && labels && total > 0 && (
        <>
          <div className={s.stats}>
            <div className={s.stat}>
              <div className={s.statValue}>{fmt(total)}</div>
              <div className={s.statLabel}>data streams right now</div>
            </div>
            <div className={s.stat}>
              <div className={s.statValue}>{fmt(names?.label_values_count ?? 0)}</div>
              <div className={s.statLabel}>kinds of measurements</div>
            </div>
            <div className={s.stat}>
              <div className={s.statValue}>{fmt(labels.label_names_count)}</div>
              <div className={s.statLabel}>kinds of tags</div>
            </div>
            <div className={s.stat}>
              <div className={s.statValue}>
                {pct(share(names?.cardinality.slice(0, 10).reduce((a, c) => a + c.series_count, 0) ?? 0, total))}
              </div>
              <div className={s.statLabel}>of your data is in the top 10 measurements</div>
            </div>
          </div>

          <section>
            <Text element="h2" variant="h4">
              What you send the most of
            </Text>
            <Text variant="bodySmall" color="secondary">
              A measurement is one thing being tracked, such as a server&apos;s memory. Tags are the details attached to
              it, such as the server name.
            </Text>
            <div className={s.scroll}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th className={s.rank}>#</th>
                    <th>Measurement</th>
                    <th className={s.num}>Data streams</th>
                    <th className={s.shareCol}>Share</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {(names?.cardinality ?? []).map((m, i) => {
                    const isOpen = open === m.label_value;
                    return (
                      <React.Fragment key={m.label_value}>
                        <tr className={s.row}>
                          <td className={s.rank}>{i + 1}</td>
                          <td className={s.mono}>
                            <IconButton
                              name={isOpen ? 'angle-down' : 'angle-right'}
                              aria-label={isOpen ? 'Hide its tags' : 'Show its tags'}
                              onClick={() => setOpen(isOpen ? undefined : m.label_value)}
                            />
                            {m.label_value}
                          </td>
                          <td className={s.num}>{fmt(m.series_count)}</td>
                          <td className={s.shareCol}>
                            <Stack alignItems="center" gap={1}>
                              <Bar value={share(m.series_count, total)} />
                              <span className={s.muted}>{pct(share(m.series_count, total))}</span>
                            </Stack>
                          </td>
                          <td className={s.actions}>
                            <LinkButton
                              size="sm"
                              variant="secondary"
                              fill="text"
                              icon="compass"
                              href={locationUtil.assureBaseUrl(exploreUrl(ds.uid, m.label_value))}
                            >
                              View
                            </LinkButton>
                            <LinkButton
                              size="sm"
                              variant="secondary"
                              fill="text"
                              icon="trash-alt"
                              href={telopiPanelUrl('data-policy')}
                              target="_blank"
                              tooltip="Owners and admins can stop sending this in the Telopi panel, under Data rules"
                            >
                              Stop sending…
                            </LinkButton>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr>
                            <td />
                            <td colSpan={4}>
                              <MetricLabels uid={ds.uid} metric={m.label_value} series={m.series_count} />
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <Text element="h2" variant="h4">
              Tags with the most different values
            </Text>
            <Text variant="bodySmall" color="secondary">
              A tag with many different values (such as user IDs, web addresses or server names) multiplies everything
              it is attached to.
            </Text>
            <div className={s.scroll}>
              <table className={s.table}>
                <thead>
                  <tr>
                    <th className={s.rank}>#</th>
                    <th>Tag</th>
                    <th className={s.num}>How many different ones</th>
                    <th className={s.shareCol}>Share of the total</th>
                  </tr>
                </thead>
                <tbody>
                  {labels.cardinality.map((l, i) => (
                    <tr key={l.label_name} className={s.row}>
                      <td className={s.rank}>{i + 1}</td>
                      <td className={s.mono}>{l.label_name}</td>
                      <td className={s.num}>{fmt(l.label_values_count)}</td>
                      <td className={s.shareCol}>
                        <Stack alignItems="center" gap={1}>
                          <Bar value={share(l.label_values_count, labels.label_values_count_total)} />
                          <span className={s.muted}>
                            {pct(share(l.label_values_count, labels.label_values_count_total))}
                          </span>
                        </Stack>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

/* eslint-disable @typescript-eslint/no-deprecated -- xl and sm, the new names, came with Grafana 13.3; this app runs from 13.2 on. */
const getStyles = (theme: GrafanaTheme2) => ({
  page: css({ display: 'flex', flexDirection: 'column', gap: theme.spacing(3), maxWidth: 1200, minWidth: 0 }),
  scroll: css({ overflowX: 'auto' }),
  stats: css({ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: theme.spacing(2) }),
  stat: css({
    padding: theme.spacing(2),
    borderRadius: theme.shape.radius.default,
    background: theme.colors.background.secondary,
    border: `1px solid ${theme.colors.border.weak}`,
  }),
  statValue: css({ fontSize: theme.typography.h2.fontSize, fontWeight: theme.typography.fontWeightMedium }),
  statLabel: css({ color: theme.colors.text.secondary }),
  table: css({
    width: '100%',
    marginTop: theme.spacing(1.5),
    borderCollapse: 'collapse',
    'th, td': {
      padding: theme.spacing(0.75, 1),
      borderBottom: `1px solid ${theme.colors.border.weak}`,
      textAlign: 'left',
    },
    th: { color: theme.colors.text.secondary, fontWeight: theme.typography.fontWeightMedium },
  }),
  row: css({ '&:hover': { background: theme.colors.action.hover } }),
  rank: css({ width: 40, color: theme.colors.text.secondary }),
  num: css({ textAlign: 'right !important' as 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }),
  shareCol: css({ width: 260, [theme.breakpoints.down('md')]: { width: 'auto' } }),
  mono: css({ fontFamily: theme.typography.fontFamilyMonospace, wordBreak: 'break-all', minWidth: 160 }),
  muted: css({
    color: theme.colors.text.secondary,
    fontSize: theme.typography.bodySmall.fontSize,
    whiteSpace: 'nowrap',
  }),
  actions: css({ whiteSpace: 'nowrap', textAlign: 'right !important' as 'right' }),
  bar: css({
    flex: 1,
    height: 8,
    minWidth: 120,
    borderRadius: theme.shape.radius.pill,
    background: theme.colors.background.canvas,
    [theme.breakpoints.down('md')]: { display: 'none' },
  }),
  barFill: css({ height: '100%', borderRadius: theme.shape.radius.pill, background: theme.colors.primary.main }),
  // On a phone it stays on the screen, while the table around it scrolls.
  detail: css({
    padding: theme.spacing(1, 0, 2),
    maxWidth: 560,
    [theme.breakpoints.down('sm')]: {
      maxWidth: 'calc(100vw - 88px)',
      'th, td': { whiteSpace: 'normal', minWidth: 0 },
    },
  }),
});
