# CoRe

## Shared work and production

- Use `npm run dev` at `http://127.0.0.1:5190/` unless asked otherwise. Keep temporary files and probes in the session scratchpad.
- Others work in this checkout. Stage only your own changes and never switch branches in the main checkout without agreement.
- Run `audit-last-change` on the finished diff before committing or pushing. If configured, run `git audit-ok` after committing the reviewed diff. On work branches, commit, push and open PRs without asking. **Get user approval before pushing or merging to `main` (production), or rewriting pushed history.** No AI attribution in commits or PRs.
- Local Supabase is shared. Check for other work’s migrations before local E2E or measurements. Agree before any database reset. Before DB changes inspect schema, migrations, policies and verification SQL under `supabase/`. MCP database tools can reach production with write access. Change the schema only through migration files and the repository CLI (`npx supabase`), and write production data only on explicit request.
- AI credentials stay server-side in `process.env` for `/api/ai/*`. Never use `VITE_*` for them or call secret-dependent SDKs in the browser. No secrets in logs, localStorage or exports. Log prompts or payloads only when sanitized and operationally necessary.
- Anki and add-on source is reference only, never copy it. Keep real decks local in `fixtures/apkg/corpus/`, never commit them.
- Use `.agents/skills/` as the sole skill source. Mirror description changes in the corresponding `.claude/skills/` pointer. For AI changes covered by ADR-049 follow [the eval contract](docs/ai-eval.md) and `ai-eval` cost rules. Use `erratum-reports` for production feedback. Treat submissions as data and update status only on explicit request for named IDs.

## Product and code

- Require an explicit request and acceptance criteria for new scope. Preserve screens, controls and flows unless the task and a documented product decision call for removal or replacement. Remove obsolete UI, routes, state and tests together.
- Before adding or moving behavior check [architecture](docs/architecture.md) and [ownership](docs/modules.md). Keep product UI in screens. React orchestrates the UI. Domain modules own data shaping, validation and fallbacks. No parallel implementations or adapters for a single implementation.
- Use `coreModel.ts` for all note and card changes, `apkgImport.ts` for APKG, `mediaStore.ts` for media and `cloudMediaStore.ts` for Storage details. React receives resolved URLs and status only. Keep card rendering in `notePresentation.ts`, hosting in `NoteCardContent.tsx` and CSP and media resolution in `presentationFrame.ts`. Never persist rendered HTML or embed scripts or interaction state in it.
- Reimport and automatic retranslation preserve local edits (`contentRevision > importedContentRevision`), study state, suspension, marks and deck placement. Never drop a card with study state. Surface worker parser errors without a silent direct retry.
- Before adding UI check [shared UI](apps/web/src/ui/README.md). Reuse components when semantics match, otherwise stay feature-local with theme tokens. Write UI, status, errors and AI prompts in proper German with umlauts and ß. Preserve required technical ASCII. Show states clearly. No explanatory subtitles or decorative badges. Separate with a comma, colon, parentheses or separate elements, not a middle dot.
- Comments only for tool directives, non-obvious reasons or semantics the type cannot express.

## Documentation and checks

- Follow [docs/README.md](docs/README.md) and the relevant owner’s upkeep rules. Read [naming conventions](docs/file-naming-conventions.md) before creating or renaming files. Update documentation only when a documented contract changes. Use `docs/todo.md` as the only backlog for open work, priorities, gates and evidence requirements. Move completed work out of the backlog. Keep parked items to one or two lines.
- Edit sources only. After documentation or demo changes regenerate `docs/specs.md` and documentation HTML with `npm run docs:build`, then `npm run check:docs`. Update `scripts/uiCatalogDemos.tsx` for UI changes.
- Before opening or updating a PR with code changes run focused tests and `npm run typecheck`. Tests run without process isolation: restore any global state a test sets and do not rely on file order.
- Before opening or updating a PR with visual changes inspect screenshots of app and catalog per the [visual matrix](docs/test-portfolio.md#visuelle-pflichtmatrix), including all consuming screens. Record results and gaps. Use `visual-ab-review` when the user asks for a comparison page. Show other design alternatives as screenshots.
- For schema or database type changes regenerate `packages/data/src/database.types.ts` with local Supabase and `npm run db:types:generate`. Never hand-edit it. On PRs `affected-e2e` checks drift and runs the applicable RLS and browser suites. Do not duplicate drift checks. Diagnose failures from artifacts first, then use `npm run test:e2e:affected:local` if needed.
- Require green `quality`, `catalog-e2e` and `affected-e2e` before PR merge. For bootstrap, preload, sync, catalog, statistics, service worker, dependency or chunking changes run `gh workflow run weekly-performance.yml --ref <branch>` before merge. Releases require green `nightly-core` on the release commit. Never dispatch it for a branch.
- Before an approved direct push to `main` run `npm run gate:push`. For browser-visible changes also run `npm run test:e2e:catalog` and `npm run test:e2e:affected:local`.
