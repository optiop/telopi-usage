# Changelog

## 0.1.1 (unreleased)

- The app has its own logo, rising bars with a point on the biggest, in place of the one it
  shared with Telopi's other apps (PLT-345).

## 0.1.0 (2026-12-15)

Usage is its own plugin, split out of optiop/telopi-ai (PLT-343).

- New plugin ID `optiop-telopiusage-app`, shown as "Telopi Usage", with Usage as
  its only and default page (`/a/optiop-telopiusage-app/usage`; `/cardinality`
  redirects there).
- No backend: the page reads Mimir through the Grafana's own data source.
- History before the split is in optiop/telopi-ai's CHANGELOG (up to 0.3.0).
