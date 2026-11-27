# Phase 01 — Frontend V3 import

Integration date: **2026-11-27** (Asia/Bangkok).

- Source repository: https://github.com/NguyenNQ-2004/GIAODIENTOOLFB.git
- Source branch: `main`.
- Verified baseline / detached HEAD: `c8f508a6be903d717dbd3506f9a7df99168c13db`.
- Source `origin/main` was the same SHA at import time; no newer revision substituted.
- Destination: https://github.com/NguyenNQ-2004/fb-marketing-pro.git
- Destination starting commit: `5edf0bf2f70c663b7e6109fb4d1d32585b67f3ef`.
- Integration branch: `feature/import-frontend-v3`.
- Official frontend path: `apps/web/`.

## Repository inspection and preservation

The destination started clean on `main` with only an 18-byte README. There was no AGENTS, ROADMAP, package manifest, lockfile, monorepo, backend, Prisma schema, database, extension, or CI workflow. No existing application or owner changes were overwritten. README was expanded. No schema comparison was possible because no schema exists; no migrations were created or executed.

The source was cloned into an external temporary directory and checked out at the exact baseline before copying tracked application files. No submodule, source Git metadata, node_modules, dist, cache, credentials or real environment file was copied. The resulting repository is self-contained.

## Imported files and layout

See [the complete 71-file manifest](FRONTEND_IMPORT_MANIFEST.md) for every imported source path, destination, source SHA-256 and adaptation status.

```text
apps/web/
  src/                  All components, pages, config, data, services, state, types, utilities and tests
  public/               All baseline assets
  index.html
  package.json
  tsconfig.json
  vite.config.ts
  .env.example
  metadata.json         Preserved AI Studio metadata; not used by the application
docs/frontend/          All nine source documents plus SOURCE_README.md
docs/design/archive/
  README.md             Explicit historical-reference notice
  stitch-v1/            All original design HTML, prompt and README
docs/phase01/           Browser result evidence from this integration
.github/workflows/frontend.yml
package.json
bun.lock
.gitignore
.env.example
AGENTS.md
ROADMAP.md
README.md
```

Every file under source `src/`, `public/`, `docs/` and `design/` is byte-identical after import. Existing tests are unchanged. All 13 screens remain: four customer screens, four auth screens, four Admin tabs and Extension popup preview. No business field, layout, design system or feature was added. MockAppService, localStorage, IndexedDB, useSyncExternalStore, immutable snapshots, task state machine, validation and idempotency remain intact.

## Workspace adaptations

- Bun **1.4.5** is the official package manager, chosen to retain the source Bun dependency graph when the destination had no existing standard. Node **24.14.1** was used; Node >=22.12 is required.
- A private root workspace owns `apps/web`; the package is now `@fb-marketing-pro/web`. Root commands: `dev:web`, `build:web`, `typecheck:web`, `test:web`. The portable `typecheck` script replaces the unused Unix-only `clean`; the original `lint`, dev, build, preview and test scripts remain.
- The single root `bun.lock` was adapted from the source and checked with `bun install --frozen-lockfile`. Stale AI Studio dependencies absent from the source package manifest (GenAI, Express, motion, dotenv and associated dependencies) were pruned. Frontend package versions were retained. The apparent root `cookie` change from 0.7.2 to 1.1.1 is a relocation of the already-locked `react-router/cookie@1.1.1` after removing Express's obsolete cookie dependency, not a frontend upgrade.
- Existing Vite alias, asset copy behavior and relative imports remain unchanged. No path fixes were needed after moving the complete app root.
- `.env.example` now documents only the actual DEMO flag, replacing unused AI Studio key/URL placeholders. Root env example points to app-local configuration; no real secrets were imported.
- Vite now rejects **all builds without explicit `VITE_DEMO_MODE=true`**, including `false`. Hiding DEMO buttons in the baseline does not implement real authentication; this guard prevents accidentally packaging the mock as a commercial production app. Opting in still creates a public prototype only.
- Root ignore rules exclude dependency trees, build output, caches, test artifacts and local env files while allowing env examples.
- A frontend CI workflow installs from the frozen lockfile, checks types, runs tests, verifies the production build guard and builds the explicit DEMO on Ubuntu. Local validation is recorded below; remote CI execution is separate.
- Source documents and source README remain unmodified for comparison. Their historical `src/`, `docs/`, `design/` and npm commands refer to the source layout. Use the root README and workspace commands for this repository. Archived Stitch HTML is not an implementation source.

## Validation performed in the destination

| Check | Result |
|---|---|
| `bun install --frozen-lockfile` | PASS, repeat install made no changes |
| `bun run typecheck:web` | PASS, no TypeScript errors |
| `bun run test:web` | PASS, 29 tests / 6 suites, 0 failed, 0 skipped |
| `VITE_DEMO_MODE=true bun run build:web` | PASS, Vite 8.4.0, 52 transformed modules |
| Build with `VITE_DEMO_MODE=false` | Correctly rejected with backend-authentication guard |
| Build with DEMO flag absent | Correctly rejected with the same guard |
| `bun run dev:web` | PASS, Vite served on localhost:3000 |
| Chromium route smoke checks | PASS: all four auth routes, /post, /dashboard, /accounts, /pricing, /admin, /extension-preview |
| DEMO access checks | PASS: guest redirected to login; customer denied Admin; quick login works for customer Pro and Admin |
| Admin tabs | PASS: overview, users, plans, payments rendered |
| Responsive checks | PASS, 25/25 across five routes and five viewports, 0px horizontal overflow |
| Console / page errors / failed HTTP requests | 0 recorded during route and responsive run |
| IndexedDB blob round trip after reload | PASS in real Chromium, not only in-memory test fallback |
| UI image upload persistence | PASS: actual PNG upload in customer draft, dashboard navigation, reload, return to /post; image decoded with positive naturalWidth |
| Fonts and public asset | PASS: Be Vietnam Pro and Material Symbols loaded; baseline public asset returned HTTP 200 |
| Visual inspection | Desktop and mobile composer screenshots inspected; CSS, fonts and responsive layout rendered |

Responsive viewports: 1920×1080, 1440×900, 1366×768, 768×1024, 390×844. Routes: /post, /dashboard, /accounts, /pricing, /admin, authenticated as Admin. Customer routes were additionally checked as the Pro customer. Browser: cached Chromium build 1254 controlled with Playwright installed outside the repository. Machine-readable results: [route/responsive run](phase01/result.json), [admin/media/font checks](phase01/extra-result.json).

## Limitations and next steps

- Build warnings inherited from the baseline: use of `__dirname` in Vite config with a future native config loader, and the minified JS chunk over 500 kB (547.33 kB / 142.42 kB gzip). These are warnings, not failed checks; no redesign or dependency upgrade was introduced to suppress them.
- Staged diff review found only baseline whitespace warnings in `apps/web/index.html` and archived Stitch HTML. These files were deliberately preserved rather than reformatted. Secret-pattern scanning found no private keys, GitHub tokens, AWS access keys or Google API keys; no dependency trees, real env files or build output are staged.
- Browser smoke and persistence checks do not exhaustively replay all business workflows. The source's prior behavioral QA report is preserved as historical evidence; it is not claimed as a new execution. The 29 automated tests were actually rerun here.
- No production deployment, real Meta publishing, payment webhook, email, scheduler, database connection, Prisma schema or Extension runtime was implemented or tested.
- External Google Fonts remain a baseline network dependency. They loaded during this run; offline font hosting was not introduced.
- Remote Ubuntu CI results must be checked on the pull request; local Windows checks do not establish CI success.
- Owner acceptance remains required. Phase 02 should start only after acceptance, beginning with a review of all 19 logical tables and API contracts before PostgreSQL/Prisma work. No Phase 02 implementation was started.

The integration commit is the commit that adds this report. Resolve it with `git log --format=%H -- docs/FRONTEND_IMPORT.md`; the final handoff provides the exact commit and PR URL. No automatic merge is authorized.
