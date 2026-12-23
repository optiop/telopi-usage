# Changelog

## 0.2.0 (2026-12-24)

- New page **Alert report**: which of your alerts cannot fire, stay on for days,
  go on and off, or are too noisy, from the last 30 days, and why. It works in
  any Grafana with Prometheus or Mimir, and says what is missing where it cannot
  answer (PLT-335, [#15](https://github.com/optiop/telopi-usage/pull/15),
  [#17](https://github.com/optiop/telopi-usage/pull/17)).
- Alerts that nothing keeps a record of are in a group of their own, "No grade",
  with the setting that gives them one
  ([#17](https://github.com/optiop/telopi-usage/pull/17)).
- The numbers on the Usage page count only what still receives data, as the
  Telopi panel does. Before, they also counted what had stopped a while ago, so
  they were too high (PLT-199,
  [#11](https://github.com/optiop/telopi-usage/pull/11)).
- The Usage page no longer says that every data stream is paid for. A plan has a
  fixed price and includes a number of them, counted at the highest day of the
  billing month, up to yesterday. The link to what you have used of your plan,
  logs, traces and AI units included, is now at the top.
- The Usage page fits on a phone, and it opens in Grafana 13.2, where it
  crashed.

## 0.1.1 (2026-12-17)

- The app has its own logo, a frame with rising bars, in place of the one it
  shared with Telopi's other apps (PLT-345).

## 0.1.0 (2026-12-15)

Usage is its own plugin, split out of optiop/telopi-ai (PLT-343).

- New plugin ID `optiop-telopiusage-app`, shown as "Telopi Usage", with Usage as
  its only and default page (`/a/optiop-telopiusage-app/usage`; `/cardinality`
  redirects there).
- No backend: the page reads Mimir through the Grafana's own data source.
- History before the split is in optiop/telopi-ai's CHANGELOG (up to 0.3.0).
