# Changelog

## Unreleased

- Savings and risks: a program that keeps many files in memory no longer counts as
  "At its limit", where the cluster says how much of its memory that is. Where it
  does not, the page says that those files are included.
- Savings and risks: the page no longer says that a server "can go". It says that
  one looks spare, and only when its processor was checked as well as its memory.
  Where only memory was checked it says that, and counts no euros. Next to it
  stands what the page cannot see.
- Savings and risks: euros are "up to". Volumes are those "no program opened", as
  one that is switched off may still need them. It also says that jobs are not
  checked, and that a lower CPU number can start more copies of a program.

## 0.3.0 (unreleased)

- New page **Savings and risks**: which Kubernetes servers and volumes you could
  do without, which programs may run out of memory, and what is reserved but not
  used, from the last 28 days
  ([#18](https://github.com/optiop/telopi-usage/pull/18)).
- Euros show only with the prices you type in, and only when a whole server or
  volume can go. Owners and admins can change the prices; everyone in the same
  Grafana sees them. The page does not see your contracts: with one, you save
  only once it ends.
- The page never advises less memory than a program used at its highest. With too
  few days of data it says "Too early to say". Savings need 28 days without a
  gap, so a Grafana that keeps fewer days shows risks, but no savings.
- Its numbers are worked out once a night by Telopi. A Grafana without that
  nightly calculation has the page, but no numbers on it.
- The Usage page says in words when no measurements arrive, and links to how to
  send some. Before, it showed zeros and empty tables.
- The Usage page says that data over your limit is refused and not counted
  there, and no longer speaks of "your plan" to those who have none.
- The Alert report gives full grades with one of the 14 days missing. Before, a
  Grafana that keeps 14 days could say "Too early to say" for two weeks after
  every short gap.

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
