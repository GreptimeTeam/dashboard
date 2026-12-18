# End-to-end suite

[Dashboard 回归测试方案与覆盖评审](./regression-plan.md)

Single-session Playwright suite for the dashboard. Every worker boots the app once and navigates
by deep link; it runs against the **built** app (`dist/`), served by `vite preview`, not the dev
server.

```bash
pnpm test         # Vitest, no browser or database required
pnpm e2e:core     # PR gate: common user paths + 8 P0 cases on seeded data
pnpm e2e:p0       # only the 8 P0 cases (for focused debugging)
pnpm e2e          # full suite, including cases that need external OTel fixtures
pnpm e2e:release  # core suite against a published release artifact (--full for everything)
pnpm e2e:seed     # just build/verify the test database (idempotent, ~150ms)
pnpm e2e:report   # open the report
```

`e2e:core` is the default browser gate and the same suite CI runs. It includes the global
menu/settings checks, Dashboard viewer, Table Query, Metrics, Logs, Traces and the P0
regressions. `e2e` is for nightly/release investigation: its OTel-dependent cases skip when
the external data is missing, so it is not a PR gate. There is no separate smoke subset;
the core suite is short enough to use directly.

Browser tests require an isolated GreptimeDB on
`http://127.0.0.1:4000` and a current `dist/` (`pnpm e2e` tells you to run `pnpm build` if it is
stale, and refuses to test a build served from somewhere else).

The P0 suite uses one instance for all queries and writes. It needs permission to create
and remove a temporary database on that instance for the schema-switch case. The paging
test checks downloaded CSV data after each append. The grid tests use Chromium clipboard
permissions limited to the preview origin. See [the regression plan](regression-plan.md).

For an existing local instance with a matching dataset, use `E2E_REUSE_DB=1 pnpm e2e:core`.
This prevents global setup from rebuilding the database or changing shared Flow, Pipeline
and dashboard objects. Tests still write fixture tables and create and remove their own
temporary schema. A missing or unreadable dataset version stops the run.

## CI

[Node.js CI](../../.github/workflows/node.js.yml) runs Vitest, builds once, then runs the
core suite against a fresh GreptimeDB v1.3.0 container with Chromium. Focused tests and
skips fail the core run. The HTML report is uploaded as the `core-e2e-report-<run attempt>`
artifact on every run and linked from the job summary; failure traces are in the same artifact.
Reports and traces are retained for seven days. In GitHub Actions the reporter prints the
run URL instead of a runner-local file URL (opening an artifact requires a GitHub sign-in).
An intentional retry error can appear under `expected-failure.txt` in the report.
Unrelated or repeated warnings remain under `warnings.txt`.

## Scope and assertions

Keep common flows on seeded data. Use a scoped route mock when recovery itself is visible to
the user, such as retrying a failed continuation. Remove routes in `finally`. Test invalid SQL
and query generation in Vitest whenever browser state is irrelevant.

Prefer visible results, independent database counts and URL state. Response checks help diagnose
backend failures but cannot prove the grid or chart rendered the data. Use request matching for
synchronisation and assert request details only for protocol contracts such as cursor reuse.
Keep selectors scoped to the current result because previous tabs can remain mounted.

Two practical consequences, both measured:

- the grids are virtualised — 60 rows produce ~13 DOM rows, so `toHaveCount(60)` is wrong; use
  `.results-count`;
- "a canvas exists" is not evidence — an empty result renders no canvas at all, and a chart that
  lost its series still has axes. `expectChartDrawn` counts painted pixels.

## Environment

Nothing needs to be set for `pnpm e2e`. The variables below exist for other setups (CI, a release
artifact, a different database) and all have working defaults:

| Variable | Default | Purpose |
| --- | --- | --- |
| `E2E_FAIL_ON_SKIP` | unset | Set to `1` to fail the run if the HTML reporter sees skipped cases. |
| `E2E_REUSE_DB` | unset | Set to `1` to require a matching existing dataset and skip seed writes. |
| `E2E_DB` | `dashboard_e2e` | Writable database. **Dropped and rebuilt** when the dataset changes; must contain an `e2e` segment and must not be a system database. |
| `E2E_EXPLORE_DB` | `public` | Read-only database for Explore/Drilldown and the trace fixtures. |
| `E2E_DB_HTTP` | `http://127.0.0.1:4000` | GreptimeDB for seeding/read-backs; also drives the preview `/v1` proxy. A non-loopback host requires `E2E_REMOTE=1`. |
| `E2E_DB_USER` / `E2E_DB_PASSWORD` / `E2E_DB_AUTH_HEADER` | empty | Auth for `/v1` (legacy `SMOKE_DB_*` names also work). |
| `E2E_DIST_DIR` | `dist` | Build under test; skips the "dist older than src" check (used by `pnpm e2e:release`). |
| `E2E_HOST` / `E2E_PORT` | `127.0.0.1` / `4173` | Where the preview server is expected. |
| `E2E_TRACES_TABLE` / `E2E_TRACES_LOGS_TABLE` / `E2E_TRACES_WINDOW_*` | `opentelemetry_traces_v2` / `opentelemetry_logs` / Nov 4 2026 | OTel data used by `06`/`10`; those tests skip when the window is empty (the skip reason is printed). |

Two guards run before any SQL: a rejected `E2E_DB`/remote host, and a served build that is not the
one in `dist/` (a warm preview server from another checkout would otherwise be tested silently).

## Dataset

`tests/e2e/data/dataset.ts` is pure: it generates the SQL and the exact `EXPECT` numbers, and
`datasetVersion()` hashes the statements. Changing anything there re-seeds the database on the next
run. Seeded rows live in a fixed hour (2026-09-19T12:00Z) so absolute windows stay deterministic;
the newest log row deliberately contains quotes, `&`, `<b>` and an emoji.

Data that is not seeded (`TRACES_*`, the `EXPLORE` logs window) belongs to `EXPLORE_DB`; the tests
that need it skip, and the reporter prints every skip reason in the summary line and the header.
Skips are printed in the summary and the report header, so a run where the trace fixtures were missing cannot look silently complete.

## Testing a published release

```bash
pnpm e2e:release            # latest release, the same cases as `pnpm e2e:core`
pnpm e2e:release v0.14.7    # a specific tag
pnpm e2e:release v0.14.7 --full  # the complete suite, same cases as `pnpm e2e`
```

One command, no build and no token: the tag comes from the `releases/latest` redirect, the
release's `build.tar.gz` (the HTML bundle the workflow publishes) is downloaded, its `sha256.txt`
verified and extracted under `artifacts/release-verify/<tag>/`, and the suite then runs against
that directory as `dist/`. Cached — delete the directory to download again. Reports land next to
it (`report.html`).

Expect failures when the tag predates features on this branch: the suite describes the current UI,
so a build cut before a feature existed cannot satisfy its cases. The default core suite is the
post-release acceptance gate. Use `--full` only to investigate a failure.

## Known limitation: self-hosting the trace fixtures

`06`/`10` read OpenTelemetry spans from `EXPLORE_DB` (default `public`), which is why they skip when
that window is empty. Pointing them at seeded data was attempted and blocked: the service map reads
`greptime_private.semantic_entities` / `semantic_relationships`, which the server derives **at
ingestion** from the trace data model. A plain `INSERT` into a table created with
`table_data_model='greptime_trace_v2'` renders the trace pages fine (gantt, attributes, service
nodes) but yields `0 calls`, so the service-map assertion cannot pass. A follow-up would seed through
the OTLP write path (`/v1/otlp/v1/traces`) and let the server build the semantic layer.

Also note the trace window is an absolute date (Nov 4 2026): once that data ages out of retention,
those nine tests skip and the summary line says why.

## Proving the suite can fail

```bash
node scripts/e2e-mutation-check.mjs          # 6 seeded defects, ~6 min
node scripts/e2e-mutation-check.mjs --list
```

Each mutation breaks one product behaviour, rebuilds, and runs the spec that should catch it. A
green run there means the assertion is decorative. The report is written to
`artifacts/e2e/mutation.md`; wire it into a nightly job, not PR CI.

## Reports

`artifacts/e2e/report.html` — one self-contained file with every test's screenshot, skip reasons
and notes. Treat it as internal: it embeds screenshots of the data under test. On failure Playwright
also keeps a trace (`trace: 'retain-on-failure'`).

Screenshot conventions:

- **one image per test**, captioned `final state — <route>` (or `failure state — <route>`), so the
  report has a 1:1 map between cards and pictures and a mostly-empty page cannot be mistaken for a
  broken run or for another test;
- pages that are inherently sparse (the ingest editors, a list after cleanup) attach their evidence
  as a note instead of another near-empty picture — `test.info().attach('verified.txt', …)`, e.g. the
  read-back `count=1, max(usage)=1.5`, shown expanded under the card;
- `snap(page, 'step.png')` remains available for the rare case where an intermediate state *is* the
  evidence; its caption is the given name, so prefix it with the step, not with a number.
