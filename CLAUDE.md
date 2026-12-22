## Project knowledge

This repository contains a **Grafana plugin**. You must Read @./.config/AGENTS/instructions.md before doing changes.

The plugin is frontend only (no `pkg/`, no Magefile): ID `optiop-telopiusage-app`, shown as "Telopi Usage", split out of optiop/telopi-ai in PLT-343. It has one page, **Usage** (`src/pages/Usage`, formerly Cardinality; the default page, and `/cardinality` redirects there; the redirects live in `src/components/App/App.tsx`). The Telopi AI plugin (optiop/telopi-ai) links here and redirects its old `/a/optiop-telopi-app/usage` path here, so keep the plugin ID and the `usage` route stable.

`src/alertReport` is the calculation of the alert report card (PLT-335), without a page until its design is agreed. Its rules live only in `grade.ts`, which must stay free of imports (Telopi's portal is to reuse it). It must never need Telopi's API: rules come from Grafana, history and data from the data sources. The grade ids are for code; the page shows plain words. `report.test.ts` holds it to the study's results on real history.

## HARD RULE: plain words in everything the app shows (PLT-331)

The people who read Telopi apps inside Grafana are managers, not engineers. Every word the app shows (page names, titles, buttons, tooltips, errors, empty states, `plugin.json`'s name and description, `src/README.md`) is plain, short, everyday language. Never show buzzwords or technical words such as "cardinality", "series", "active series", "telemetry", "observability", "PromQL", "ingest", "label values", "leverage", "insights" or "seamless". When a technical idea cannot be avoided, say what it means ("how much data you send", "what costs you the most", "data streams", "tags"). Names of products the customer knows (Grafana, Kubernetes, Telopi) are fine. Code, comments and these docs may stay technical.
