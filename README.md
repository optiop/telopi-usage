# Telopi Usage for Grafana

Telopi's Usage app for each customer's Grafana. It was split out of
[optiop/telopi-ai](https://github.com/optiop/telopi-ai) (formerly `telopi-app`)
so that Usage and Telopi AI can be versioned, released and enabled on their own (PLT-343).

It is a frontend-only [Grafana Scenes](https://grafana.com/developers/scenes) app
plugin, `optiop-telopiusage-app`, shown in Grafana's menu as **Telopi Usage**,
with two pages, Alert report (below) and:

- **Usage** (`/a/optiop-telopiusage-app/usage`, the default page; the old
  `/cardinality` path redirects there): which data costs the most, from Mimir's
  cardinality API read through the Grafana's Mimir data source
  (`/api/datasources/proxy/uid/<uid>/api/v1/cardinality/...`). The data source
  sends the tenant's `X-Scope-OrgID`, so a Grafana sees only its own tenant.
  Mimir must have `cardinality_analysis_enabled` for the tenant. On the page,
  series are "data streams", metric names "measurements" and labels "tags";
  dropping data is set in the Telopi panel's Data rules.

### Alert report

The page **Alert report** (`/a/optiop-telopiusage-app/alert-report`,
`src/pages/AlertReport`) shows which alerts need a look and why. It is worked out
each time the page opens; nothing is stored.

`src/alertReport` grades every alert rule by its last 30 days (PLT-335). It asks
only this Grafana and its data sources, never Telopi's API, so it also works in
a Grafana that Telopi does not run.

- `grade.ts`: the grades and their limits. The only place for them, and without
  imports, so that Telopi's portal can use the file with its own alert history.
- `promql.ts`: whether an alert can fire at all with the data that arrives.
- `history.ts`: the queries for the alert history, and what they mean.
- `report.ts`: puts rules, history and data together. `load.ts` reads them, the
  history in slices of 6 days at once, which is several times faster than 30 days
  in one.
- `testdata/thirty-days.json`: thirty days of a cluster of ours with the names
  replaced; its test holds the grades to the ones the study found.

Two things it takes care of:

- When the program that checks the rules restarts, the old firing stays visible
  for five more minutes and a rule without `for` starts a new one. Those are
  joined, so a restart is not counted as firing again.
- An alert that is on by design, without looking at any data (a watchdog), is
  never "left on".

Grafana lists the page under _More apps > Telopi Usage_. An app cannot choose
another place for a page; the person who runs the Grafana can, for example among
the alerting pages:

```ini
[navigation.app_standalone_pages]
/a/optiop-telopiusage-app/alert-report = alerting 100
```

#### What a self-hosted Grafana needs

| | |
| --- | --- |
| Grafana | 13.2 or newer, as for the whole app |
| Data source | Prometheus or Mimir. The person needs to be allowed to query it and to see alert rules |
| History | 30 days kept there for a full answer; with less than 14, only clear problems are named |
| Alert rules in Prometheus or Mimir | Nothing more: they record their history as `ALERTS` themselves. If the rules run in another Prometheus or Thanos ruler, its `ALERTS` and `ALERTS_FOR_STATE` must reach this data source |
| Rules Grafana runs itself | `[unified_alerting.state_history]` with `enabled = true`, `backend = prometheus` (or `multiple` with it) and `prometheus_target_datasource_uid` set to this data source. Without it they get no grade unless one has been on for a day |
| Alert rules in Loki | `ruler.remote_write` to the same Prometheus or Mimir. Without it, as above |

Old links to `/a/optiop-telopi-app/usage` and `/a/optiop-telopi-app/cardinality`
are redirected here by the Telopi AI plugin, and Telopi AI's "Usage" answer cards
link here.

Everything the app shows is written in plain, everyday words for managers (the
hard rule in `CLAUDE.md`, PLT-331).

The Telopi panel's address follows the Grafana's host (`src/telopiPanel.ts`):
a host under `stage.telopi.com` links to stage, anything else to prod.

## Develop

```bash
npm ci
npm run dev        # rebuilds into dist/ on change
npm run server     # Grafana (Telopi's image), Mimir, Loki and Tempo on localhost:3000
npm run typecheck && npm run lint && npm run test:ci
```

## Release

Bump `version` in `package.json`, add its section to `CHANGELOG.md`, merge, then
push the tag `vX.Y.Z`. The _Release_ workflow builds the plugin and publishes
`optiop-telopiusage-app-X.Y.Z.zip` with its SHA-256 as the GitHub release.
Telopi's tenant Grafanas install it from there, pinned by version (optiop/gaas,
`grafana.plugins` in a tenant's values). The repository must be public because
Grafana's installer cannot send a token.
