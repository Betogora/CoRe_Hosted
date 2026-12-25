# AGENTS.md

This file is the repository entrypoint for every coding agent (Codex reads it
directly; Claude Code loads it as project instructions). It defines sources of
truth, architecture boundaries, validation requirements, and working
agreements. Anything the repository needs belongs here, not in personal or
tool-specific instruction files.

## Scope

- Implement the requested behavior and what it needs for correctness. Leave
  unrelated cleanup and adjacent roadmap items out of scope.
- Choose a straightforward implementation that fits the existing architecture,
  considering maintainability and expected performance. Do not add parallel
  implementations.

## Local Development

- Use `npm run dev`; the local URL is `http://127.0.0.1:5190/`. Use port
  `5190` unless the task explicitly requires another port.

## Canonical Documentation

`docs/README.md` maps every question to its source document; read only the
documents and sections the task needs.

- `docs/specs.md`: generated topic index. Read only the relevant chapters in
  `docs/specs/` and their linked contracts. Edit those sources, never the index.
- `docs/architecture.md`: current architecture, ownership in `docs/modules.md`, invariants,
  persisted terminology, and implemented APIs.
- `docs/decisions.md`: ADRs and durable product and architecture decisions.
- `docs/todo.md`: the only source for open scope, priorities, acceptance gates,
  and required evidence; context, not permission to implement adjacent items.
- `docs/test-portfolio.md`: test categories, runs, the visual matrix,
  performance gates, and known test pitfalls.
- `docs/status.md`, `docs/operations.md`, `docs/history.md`, `docs/ai-eval.md`,
  `docs/anki-format-analysis.md`, `docs/file-naming-conventions.md`: status,
  runbooks, operational evidence, the AI eval, verified Anki behavior, and file
  naming (read before creating or renaming files).
- `supabase/`: schema anchors, migrations, policies, and verification SQL.

## Repository Boundaries

`docs/architecture.md` owns module ownership, import limits, and domain
invariants; `scripts/verifyModuleBoundaries.ts` enforces the import limits in
`npm run typecheck`. The seams changes most often touch:

- `apps/web/` is the web app, `apps/mobile/` the Android shell around its build,
  `packages/core/` the learning rules, card model, renderer, and contracts,
  `packages/data/` the account data, sync, and commands, `api/` and
  `server/` the Vercel functions. The packages run without a browser and never
  import the app; import across them with `#core/…` and `#data/…`
  (`#web/…` only in tests and scripts). Code that a Vercel function runs uses relative
  paths ending in `.js`.
- `apps/web/src/App.tsx` orchestrates the screens; product UI lives in
  `apps/web/src/screens/`, domain logic in focused modules. Before adding
  product UI, check `apps/web/src/ui/README.md` and reuse its modules where they
  preserve the feature semantics; otherwise keep the feature local with the
  semantic theme tokens.
- `packages/core/src/coreTypes.ts` is the canonical type source for the
  normalized core forms. `coreModel.ts` beside it is the only public seam for
  creating, changing, deleting, restoring, and duplicating notes and their
  cards; manual, import, and AI paths all use it, and `coreModel/` stays private
  behind it.
- `packages/core/src/notePresentation.ts` and
  `apps/web/src/ui/NoteCardContent.tsx` are the only card renderer and host;
  `packages/core/src/presentationFrame.ts` owns the CSP and media URL
  resolution. Never put scripts or interaction state into card HTML, and never
  persist rendered HTML.
- `apps/web/src/apkgImport.ts` is the public APKG seam; worker, protocol, ZIP,
  and SQLite stay private. `apps/web/src/mediaStore.ts` is the public media seam
  and `packages/data/src/cloudMediaStore.ts` owns Storage details; React consumes
  only resolved URLs and media status.
- External payloads stay `unknown` until their owning module validates them.
  Schemas live with their trust boundary
  (`packages/data/src/cloudRepositoryValidation.ts`,
  `packages/core/src/aiCardVariantContract.ts`), never in a central mega-schema.
- `packages/data/src/database.types.ts` is generated output; never edit it
  manually.

## Product And Data Invariants

- Preserve visible screens, controls, features, and flows unless their removal
  or replacement is part of the task, backed by a documented product decision;
  then remove obsolete UI, routing, state, and tests together, without parallel
  compatibility paths.
- APKG reimport and automatic re-translation preserve locally edited notes
  (`contentRevision` > `importedContentRevision`); study state, suspension,
  mark, and deck placement always survive, and no card with study state is
  dropped.
- Parser failures from an active APKG worker stay visible; no silent
  direct-parser retry.
- AI provider credentials are server-only: `/api/ai/*` routes read them only
  from `process.env`. No `VITE_*` AI credentials, no secret-dependent provider
  SDK calls in the browser, no secrets in `localStorage` or exports.
- Never log raw secrets; log raw prompts or payloads only when sanitized and
  operationally required.
- Read Anki and add-on source code only as a reference; never copy it.
  Real-world decks stay local in `fixtures/apkg/corpus/` and are never
  committed.

## Working Agreements

- On a work branch, commit, push, and open pull requests without asking, once
  `audit-last-change` has run on the finished diff; stage only your own
  changes. Ask the user before anything lands on `main` (commit, push, or
  merge; `main` deploys production) and before rewriting pushed history.
- Commits and pull requests carry no AI attribution (no agent
  `Co-Authored-By` trailer, no "Generated with" line).
- Create temporary and probe files only in the session scratchpad; none may
  remain in the repository.
- Others work in the same checkout: do not switch branches in the main working
  folder without agreement; read shelved work with `git show <commit>`.
- The local Supabase stack is shared: before local E2E runs or measurements,
  check for migrations from other work and agree before `db reset`.
- Repository skills have their only content source in `.agents/skills/`; the
  same-named `.claude/skills/` entries only point there. A changed
  `description` is updated in both.

## Architecture Guidance

- Prefer small, testable interfaces and deep modules that hide their own data
  shaping, validation, and fallback behavior; React callers only orchestrate
  the UI. No adapter or seam for only one current implementation.
- Before moving behavior between modules, verify the ownership and import rules
  in `docs/architecture.md`; before database changes, inspect the schema
  anchors, migrations, policies, and verification SQL.

## Code Comments

- Comment only tool directives, why non-obvious code must stay (external
  formats, platform quirks, races, performance), and what a type cannot say
  (`null`, `false`, absence, units). Everything else goes: restated names, UI
  descriptions, rules from specs or ADRs, work-package IDs.

## UI Copy

- Write user-facing UI copy, status messages, error messages, and AI prompts in
  German, with proper Unicode spelling (`ä`, `ö`, `ü`, `Ä`, `Ö`, `Ü`, `ß`; never
  `ae`, `oe`, `ue`, `ss` as substitutes).
- Keep ASCII where required for technical identifiers, routes, enum values,
  JSON fields, import formats, and external API or schema names.
- No explanatory subtitles or decorative badges; mark states clearly instead.
- No middle dots (`·`) as separators in the UI: use parentheses, a colon, a comma,
  a sentence, or separate elements.

## Documentation

`docs/README.md` („Pflege“) and each document's section „Pflege dieser Datei“
own the upkeep rules. In short:

- Update documentation only when a documented contract changes, in the owner
  `docs/README.md` names. Keep documents as short as their contracts allow:
  replace or delete obsolete, duplicated, or code-derivable text instead of
  appending; never drop a still-valid contract, decision, or
  acceptance criterion: move it to its owner and keep links valid.
- Specs describe purpose, rules, data flows, and decisions that would survive a
  full UI redesign; controls, labels, layout, sizes, shortcuts, input devices,
  and per-view states stay out.
- All `docs/*.html` files are generated: edit the Markdown or catalog source,
  then run `npm run docs:build` and `npm run check:docs`. UI work updates the
  component demos in `scripts/uiCatalogDemos.tsx` and inspects both catalog and
  app; new exported shared UI components need a catalog group and visible demo.
- Keep linked headings stable. Review long sections and changed rules for
  duplicates, superseded claims and missing acceptance criteria. Length is
  advisory. Preserve examples that clarify boundary cases.
- Product scope requires an explicit request and acceptance criteria. Retired
  routes or historical work do not authorize a feature.
- `docs/todo.md` changes only with open scope, priority, gates, or required
  evidence. Completed work leaves it (details in commits and pull requests,
  operational evidence in `docs/history.md`); parked items under „Später“ stay
  one or two lines; no competing TODO files.

## Testing And Validation

Choose checks proportionate to the affected area. `docs/test-portfolio.md` owns
categories, commands, CI jobs, the visual matrix, and known pitfalls.

| Change | Before opening or updating the PR | Automatic on the PR |
| --- | --- | --- |
| Any code change | focused tests for the changed behavior; `npm run typecheck` | `quality` runs `npm run gate:push` |
| Browser-visible behavior, schema, RLS | — | `affected-e2e` runs the affected specs and, for `supabase/` or `tests/rls/`, the full RLS suite; shared infrastructure, migrations, app shell, or dependencies escalate to the full suite |
| Visual UI change | [visual matrix](docs/test-portfolio.md#visuelle-pflichtmatrix) with screenshots | — |
| Bootstrap, preload, sync, catalog, statistics, service worker, dependencies, chunking | `gh workflow run weekly-performance.yml --ref <branch>` before merge | — |
| Schema or generated database types | `npm run db:types:generate` with local Supabase | `affected-e2e` checks type drift; add no further drift checks |
| Release commit | — | green `nightly-core` on that commit (daily on `main`, on published releases, or dispatched) |

- `quality`, `catalog-e2e`, and `affected-e2e` are required checks; auto-merge
  waits for them.
- Add or update focused tests for requested behavior and credible regression
  risks (scheduler and review, variants and normalization, APKG, templates and
  media, AI jobs and chat contracts, cloud repository, note and card creation).
  Tests live beside the module (`*.test.{ts,tsx}`) unless the structure
  already sets another location such as `api/` or `tests/rls/`. Restore any
  global state a test sets; never rely on file order.
- Debug a red `affected-e2e` from its artifacts first; reproduce it with
  `npm run test:e2e:affected:local` only when they do not explain it. Never
  dispatch `nightly-core` for a branch.
- Visual checks record screenshots, results, and unverified cases; shared UI or
  app-shell changes include every consuming screen. Type checks and geometry
  assertions do not replace visual inspection.
- A direct push to `main` skips the PR jobs: run `npm run gate:push` and, for
  browser-visible changes, `npm run test:e2e:catalog` and
  `npm run test:e2e:affected:local` first.

## Completion Check

Before handing off a change, verify that:

- repository ownership boundaries remain intact and generated files were not
  edited manually;
- visible behavior was not removed unintentionally;
- canonical documentation was updated only when its contract changed;
- focused and broader checks match the actual risk;
- the diff contains no unnecessary helpers, wrappers, guards, branches,
  comments, or compatibility paths.
