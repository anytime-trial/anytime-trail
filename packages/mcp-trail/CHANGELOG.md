# Changelog

All notable changes to the "mcp-trail" package will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Added `unrecordedApprovals` to `get_doctrine_agreement` (a count) and `list_instruction_judgments` (a list with location and text). It shows the `承認` entries in `log.md` that could not be ingested as judgments because of their format. It is `null` when they could not be counted.

### Fixed

- `cochange_partners` of `get_plan_context` returned deleted files and paths from before a rename. Renames are now followed to the current path, and files that no longer exist are left out and counted in `missing_files_excluded`. Files under the target paths are no longer listed as partners.
- `recurring_bugs` of `get_plan_context` included bugs that occurred only once. It now returns only groups of 2 or more, and also counts bugs recorded under the path from before a rename.

### Removed

- Removed `asOf`, `asOfSource`, and the `ingest_error` entry of `incomplete` from the `meta` of `get_bug_history`, `list_recurring_bugs`, `get_bug_causality`, `list_review_target_hints`, `get_review_history`, `list_unaddressed_review_findings`, and `get_plan_context`, because the tables `caravan_pipeline_state` and `caravan_pipeline_runs` were retired. The `meta` of these tools now carries only `incomplete`, and is an empty object when there is nothing to report. The `meta` of the code graph tools is unchanged.
- Removed `underspecifiedResolved`, `judgmentLogWarnings`, and `missingMaterials` from `get_doctrine_agreement`, because the tables `caravan_doctrine_point_resolutions` and `caravan_failed_items` were retired. A judgment that declared points stays out of the agreement-rate denominator even after the points are answered. `unreadableDeclarations` now counts only unreadable declaration columns.
- Removed `pointResolutions` from the judgments of `get_acceptance_review`. The Markdown no longer splits the points the instruction did not determine into resolved and unresolved, and no longer shows the answers.
- Removed the `medium` (code changed in last 7 days) and `low` (no review in last 90 days) candidates from `list_review_target_hints`. `priority` is now always `high`.
- Removed the `detect_drift` and `explain_drift` tools, as drift detection was discontinued.
- Removed the `list_boundary_drift` tool, as boundary drift detection was discontinued.
- Removed the `get_important_files` tool, as the analysis results it read were discontinued.
- Removed candidates based on unaddressed review findings from `list_review_target_hints`. It returns only files touched by regression fixes in the last 30 days.
- Removed the `check_alignment` tool (spec alignment check).
- Removed `episodes` from the `search_caravan_book` response and `root_cause_episode` from `get_bug_causality`. Both were always empty after conversation ingestion was removed.
- Dropped vector search and the `OLLAMA_BASE_URL` variable from `search_caravan_book`, which is now keyword search only.

### Fixed

- Every database-backed tool failed in the published `anytime-trail` VSIX with `Cannot read properties of undefined (reading 'indexOf')`. The production webpack build minified the vendored `bindings` package, dropping the side-effect-free `dummy.stack` reference it uses to resolve the native binary path. Database opens are now centralised in `openBetterSqlite3`, which passes the bundled `.node` file explicitly through `nativeBinding` so the `bindings` resolution path is never taken.
- `list_open_instructions` reported its caravan-book to activity fallback as two unrelated errors. Both databases share the same open path, so the common cause is now reported once through `describeDbOpenFailure`.

### Added

- `runStartupDbSelfCheck` opens each database once in read-only mode at startup and writes an explicit warning to stderr when none of them can be opened, so a total outage of the database tools is visible instead of surfacing only as one-line errors from individual tools.

### Changed

- Added the ADR threat taxonomy and detection prompt tools, backed by the trail-core schema.
- The activity / memory databases resolve as `activity.db` / `caravan-book.db` following the rename.
- Replaced `sql.js` (WASM) with `better-sqlite3` (native) for all SQLite access. memory-core / trail-db / trail-server are all on better-sqlite3 now and `vsce package --no-dependencies` bundling pattern is no longer in use, so the WASM round-trip is unnecessary. The `tmp + rename` atomic write in `openTrailDb` is replaced by better-sqlite3's WAL checkpoint on close.

## [0.10.1] - 2026-05-08

### Added

- SQLite direct access for read tools (`get_c4_model`, `list_elements`, `list_groups`, `list_relationships`, `list_communities`) so MCP clients work without the Anytime Trail sidebar running
- Probe-based fallback for write tools: routes via TrailDataServer HTTP when alive, falls back to SQLite direct writes (WAL + exponential backoff retry) when not
- Environment variables `TRAIL_DB_PATH`, `TRAIL_WORKSPACE_PATH`, `MCP_TRAIL_FORCE_DIRECT` for CI / headless usage
- VS Code extension passes `TRAIL_WORKSPACE_PATH` to the bundled mcp-trail server for workspace-aware DB resolution

### Fixed

- Switched sql.js loader from `sql-asm.js` (asm.js, 16 MB heap) to `sql-wasm.js`/`sql-wasm.wasm` (WASM, up to 2 GB heap) to prevent OOM when saving large code graphs

### Changed

- Analyze tools (`analyze_current_code`, `analyze_release_code`, `analyze_all`, `get_analyze_status`) still require TrailDataServer; emit explicit error when unavailable
- Use `sql.js` WASM backend instead of `better-sqlite3` to remain compatible with the `vsce package --no-dependencies` distribution model

## [0.10.0] - 2026-05-04

### Added

- Community write tools (`upsert_community_mappings`, `upsert_community_summaries`) to avoid in-memory DB conflicts
- Analyze pipeline trigger tools and HTTP API endpoints

## [0.9.1] - 2026-05-02

### Changed

- Added to monorepo workspaces with Jest coverage configuration
