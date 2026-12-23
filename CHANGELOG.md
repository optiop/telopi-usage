# Changelog

## Unreleased

- New page **Savings and risks**: which Kubernetes servers and volumes you could
  do without, which programs may run out of memory, and what is reserved but not
  used, from the last 28 days. Euros show only with the prices you type in, and
  only when a whole server or volume can go (PLT-334,
  [#18](https://github.com/optiop/telopi-usage/pull/18)).
- New page **Alert report**: which of your alerts cannot fire, stay on for days,
  go on and off, or are too noisy, from the last 30 days, and why. It works in
  any Grafana with Prometheus or Mimir, and says what is missing where it cannot
  answer (PLT-335, [#15](https://github.com/optiop/telopi-usage/pull/15) and the
  page's own pull request).
- The numbers count only what still receives data, as the bill and the Telopi
  panel do. Before, they also counted what had stopped a while ago, so they
  read higher than the bill (PLT-199,
  [#11](https://github.com/optiop/telopi-usage/pull/11)).

## 0.1.1 (unreleased)

- The app has its own logo, a frame with rising bars, in place of the one it
  shared with Telopi's other apps (PLT-345).

## 0.1.0 (2026-12-15)

Usage is its own plugin, split out of optiop/telopi-ai (PLT-343).

- New plugin ID `optiop-telopiusage-app`, shown as "Telopi Usage", with Usage as
  its only and default page (`/a/optiop-telopiusage-app/usage`; `/cardinality`
  redirects there).
- No backend: the page reads Mimir through the Grafana's own data source.
- History before the split is in optiop/telopi-ai's CHANGELOG (up to 0.3.0).
