# Change Log

All notable changes to the "Anytime Database" extension will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

### Fixed

- Fixed the README language links (日本語 | English), which pointed to files that no longer exist; the `graph-core` link in the ER diagram section now points to its current location.

## [0.5.1] - 2026-12-28

### Fixed

- Sending graphs used for C4 diagrams and similar views (more than 10 MB each) to Supabase could fail because the connection was cut off midway. They are now compressed before sending. **Compressed graphs can only be displayed by a version of trail-web that supports them. If you host trail-web yourself, update it first.**
- Syncing to Supabase stopped with a `trail_repos_repo_name_key` unique constraint violation when `activity.db` contained a repository with an empty name. Its data is now sent under the "unresolved repository" row (`repo_id` 0) in Supabase.

## [0.5.0] - 2026-12-28

### Removed

- Tables in `activity.db` that are no longer used: monthly DORA metrics (`activity_dora_metrics`), cross-source correlations (`activity_cross_source_correlations`), the old acceptance ledger (`acceptance_records`), the emergency audit log (`activity_emergency_log`), the record of corrective prompts (`activity_user_feedback_entries`), the per-file and per-function analysis results (`activity_current_file_analysis` and `activity_current_function_analysis`), boundary drift detection (`activity_boundary_drift_runs` and `activity_boundary_drift_warnings`), code graphs of individual commits (`activity_commit_code_graphs`), safe points (`activity_safe_points`), old retrospective records (`flight_reviews` and `flight_reviews__pre_move_backup`), rationale comments (`activity_code_decision_comments`), files changed between releases (`activity_release_files`), and test coverage (`activity_current_coverage` and `activity_release_coverage`). **They are deleted with any remaining rows the first time you sync to Supabase with this version, even if Anytime Trail has not been updated. This cannot be undone.** To keep them, quit VS Code and copy `activity.db` before updating.

## [0.4.1] - 2026-12-27

### Fixed

- The log showed `[object Object]` for errors that are not `Error` objects, such as those from Supabase. It now shows the contents as JSON. Values of credential fields such as passwords, tokens, and API keys are replaced with `[REDACTED]`.
- The ER diagram now has a name that screen readers can announce.

### Security

- The nonce in the editor's Content Security Policy is now generated with a cryptographically secure random number generator.

## [0.4.0] - 2026-12-26

### Fixed

- `INSERT ... SELECT`, `UPDATE` and `DELETE` run from the SQL input are no longer silently limited to `anytimeDatabase.query.maxRows` + 1 rows (1,001 by default). Data changed with these statements in 0.3.14 or earlier may have been only partly updated.
- A page response that arrives late no longer overwrites newer content.
- Merely opening a database no longer blocks writes from other processes. The write lock is taken on the first mutating statement and released on save or revert. Opened databases are no longer converted to WAL.
- The extension no longer creates or migrates `activity.db` on activation. The Trail DB is opened only when a Supabase sync runs, and never when no folder is open.
- `INSERT ... RETURNING` and `PRAGMA user_version = n` now mark the document as unsaved.
- `Ctrl+Z` no longer clears the unsaved marker while leaving the changes to be discarded without a prompt on close.
- A database containing a table whose name has a hyphen or non-ASCII characters can now be opened.
- The editor no longer stays on "Loading database..." after the webview is reloaded.
- DDL, `PRAGMA` and `INSERT ... RETURNING` no longer fail with a syntax error when run from the SQL input.
- Opening a table no longer re-fetches its rows endlessly.
- Reading `PRAGMA journal_mode` or running an `EXPLAIN` statement no longer marks the document as unsaved.
- When SQLite rolls back the whole transaction for a failed statement, the error now says that earlier unsaved changes were discarded as well.
- Closing the window with unsaved changes is no longer treated as backed up, so the confirmation is not skipped.
- The row limit now applies to a `SELECT` that ends with a line comment.

### Changed

- `BEGIN` / `COMMIT` / `ROLLBACK` / `SAVEPOINT` / `RELEASE` can no longer be run from the SQL input. Use save and revert instead.
- The last-imported time of the Trail DB in the activity bar is shown only after a Supabase sync has run.

### Security

- Destination and credential settings for S3 and Supabase (`anytimeDatabase.s3.*`, `anytimeTrail.remote.*`) are no longer read from workspace settings. A repository's `.vscode/settings.json` could redirect backup uploads.
- In untrusted workspaces, workspace values of `anytimeDatabase.storagePath` and `anytimeDatabase.openMode` are ignored.

## [0.3.14] - 2026-11-30

### Fixed

- "Restore from backup" now writes back through SQLite's online backup API. Restoring no longer corrupts the database while the Trail daemon or another window has it open, and open connections see the restored content immediately.

### Database Core (database-core / database-viewer)

- Added `copySqliteDbOnline` and the `snapshot` / `onlineCopy` paths in `FileBackupManager`. `restoreFromBackup` now returns a Promise.

## [0.3.13] - 2026-10-03

### Database Core (database-core / database-viewer)

- The menu backdrop is hidden with `aria-hidden`, and minor refactors (no behaviour change).

## [0.3.12] - 2026-09-13

### Database Core (database-core / database-viewer)

- The selected row of a list conveys its state with `aria-current`, and the menu backdrop is marked `role="presentation"` (Sonar S6811).

## [0.3.11] - 2026-08-20

### Fixed

- `webpack --mode production` minified the vendored CJS (`better-sqlite3`, `bindings`, `file-uri-to-path`) that `copy-webpack-plugin` emits, which breaks the stack-trace trick `bindings` uses to locate the native binary. This extension did not fail in practice because it always passes `nativeBinding` explicitly, but the broken files were shipped in `dist`. The copy patterns now declare `info: { minimized: true }`.

### Database Core (database-core / database-viewer)

- Version bump only. No functional changes.

## [0.3.10] - 2026-08-11

### Changed

- Rebuilt against the updated `trail-activity`, `trail-db` and `graph-core` packages, which received behavior-neutral complexity refactors. The extension itself is unchanged.

### Database Core (database-core / database-viewer)

- Version bump only. No functional changes.

## [0.3.9] - 2026-08-09

### Changed

- Followed the `trail-core` to `trail-activity` package rename in the extension entry point, the database provider and the build configuration. The bundle changes, but there is no behavioral difference.

## [0.3.8] - 2026-08-08

### Changed

- Setting descriptions and localized strings now refer to `activity.db`, following the Trail database rename.

## [0.3.7] - 2026-08-03

### Changed

- Added `homepage` to the extension manifest so the Marketplace listing links back to the project site.
- Added links to the project site and the other Anytime extensions in the README.

### Database Core (database-core / database-viewer)

- 変更なし（バージョン同期のみ）

## [0.3.6] - 2026-08-01

### Changed

- Rebuilt against the updated viewer bundle.

### Database Core (database-core / database-viewer)

- database-viewer のスタイル注入を ui-core の `ensureStyle` へ集約

## [0.3.5] - 2026-07-30

### Fixed

- `ts-loader`'s `configFile` is now an absolute path, removing intermittent build failures where the parent-directory lookup picked up the root `tsconfig` and produced an empty program.

## [0.3.4] - 2026-07-22

### Fixed

- Bundles an `@anytime-markdown/trail-db` fix for Codex session `messages` disappearing: the Codex import path derived `messages.uuid` as `codex-${seq}` with `seq` reset per session, and because `messages.uuid` is a cross-session PRIMARY KEY written via `INSERT OR REPLACE`, a later-imported session silently overwrote an earlier session's rows (only 23 of 243 Codex sessions had retained their `messages`, so Codex bars were missing from the trail-viewer agent tab). uuid derivation now includes the session ID, and a migration removes the stale rows.
- A follow-up fix from pre-merge review corrected two related gaps in the same change: the row-removal migration was not also deleting dependent `message_tool_calls` rows (foreign keys are disabled, so orphans accumulated silently and re-import could double-count tool calls), and the two code paths that derive Codex uuids (import vs. commit backfill) disagreed on `seq` progression for rollouts containing `event_msg` records.

### Database Core (database-core / database-viewer)

- No functional changes (dependency update only).

## [0.3.3] - 2026-07-17

### Database Core (database-core / database-viewer)

- `FileBackupManager` handles files of 2 GiB or larger without loading them wholly into memory, and treats uncompressed generations as part of the generation series. New options for the backup suffix and for disabling the failure latch.

## [0.3.2] - 2026-07-14

### Fixed

- Timestamps shown by the extension are rendered in the local timezone. The Extension Host runs with `TZ=UTC` on WSL, so `Date`'s local getters were returning UTC values.

## [0.3.1] - 2026-06-13

### Changed

- Upgraded to TypeScript 6.0.3 (monorepo-wide build toolchain update).

## [0.3.0] - 2026-06-08

### Changed

- Removed the redundant MUI wrapper now that `database-viewer` is self-themed.

### Fixed

- Bundle `better-sqlite3` built for the VS Code Node 24 target (Node 24 ABI) and limit `prepare-native` reuse to matching targets.

### Database Core (database-core / database-viewer)

- `database-viewer` fully dropped `@mui` in favor of an in-house `ui/` kit (MUI reduction Phase 3d).

## [0.2.5] - 2026-05-27

### Database Core (database-core / database-viewer)

- SonarCloud code quality improvements (reduced cognitive complexity, mechanical safe fixes).

## [0.2.4] - 2026-05-24

### Changed

- Migrated `storagePath` / `docsPath` settings from the trail VS Code extension to this extension

### Database Core (database-core / database-viewer)

- `database-core`: removed polynomial ReDoS from `limitDetection` regex (double `\s*`)

## [0.2.3] - 2026-05-21

### Changed

- Version bump synchronized with `database-core` / `database-viewer` 0.2.3 (no extension-specific source changes)

### Database Core (database-core / database-viewer)

- `database-core`: improved unit-test coverage to 99% (each adapter to 90%+)

## [0.2.2] - 2026-05-20

### Security

- Validate `postMessage` data shape in `makeTransport` before dispatching to listeners: added `typeof === 'object'` and `typeof type === 'string'` guards to fix `InsufficientPostmessageValidation` (SnykCode)

### Database Core (database-core / database-viewer)

- Version bump only (no source changes)

## [0.2.1] - 2026-05-17

### Added

- Bundled MIT `LICENSE` file in the VSIX. `package.json` already declared `"license": "MIT"`, but the file itself was missing from the published extension

### Database Core (database-core / database-viewer)

- Version bump only (no source changes)

## [0.2.0] - 2026-05-16

### Added

- `anytime-database.uploadBackupToS3` command to upload the latest `.bak.1.gz` from the TreeView to AWS S3
- Settings `anytimeDatabase.s3.bucket` / `s3.region` / `s3.prefix` / `s3.accessKeyId` / `s3.secretAccessKey`
- All workspace DB files are now listed under the SQLite tree node

### Changed

- Backup UI moved from `vscode-trail-extension` to `vscode-database-extension`
- Split `BackupTreeItem` `contextValue` to enable command targeting per backup type

### Security

- Hardened regex literals against polynomial backtracking (ReDoS)
- 4 webview message listeners now verify message origin before handling events

### Database Core (database-core)

- `FileBackupManager` extracted from `trail-db` into `database-core` for shared rolling backup handling

## [0.1.0] - 2026-05-15

### Added

- Initial release. SQLite database browser for VS Code
- Custom Editor for `*.db` / `*.sqlite` / `*.sqlite3` / `*.db3` files
- Activity Bar `Anytime Database` panel with SQLite / Supabase / PostgreSQL backends, status, last imported timestamp, and Backups tree
- Configuration:
  - `anytimeDatabase.openMode` (readwrite / readonly)
  - `anytimeDatabase.query.maxRows` (default 1000)
  - `anytimeDatabase.query.warnThresholdMs` (default 5000)
- Commands:
  - `anytime-database.syncToSupabase`
  - `anytime-database.reconnectSupabase`
- Per-platform VSIX distribution (linux/darwin/win32 × x64/arm64) for `better-sqlite3` native binary
- Transaction-based save flow (`BEGIN IMMEDIATE` → `COMMIT` / `ROLLBACK`) for read-write mode
- Webview ↔ Extension Host IPC bridge with ready-handshake (init message sent only after webview signals ready)
- l10n bundle (`l10n/bundle.l10n.json` + `l10n/bundle.l10n.ja.json`) for runtime tree-item labels
- `DbLogger` (`Anytime Database` Output channel) with timestamps and `Error.stack` for error logs

### Changed

- Removed `sql.js` from the extension bundle and rely on native `better-sqlite3` only (Phase 4)
- `database-viewer` migrated to self-contained i18n; webview shim updated accordingly

### Fixed

- Avoided `navigator` access and broken dynamic import resolution in the webview bundle

### Database Core (database-core / database-viewer)

- Initial release of the SQLite adapter layer (`BetterSqlite3Adapter`, `SqlJsAdapter`, `PaginatedSqlSheetAdapter`) and database UI (`DatabaseEditor`, `ErdView`, `TableTree`, `ResultGrid`, `SqlEditorPanel`). See `packages/database-core/CHANGELOG.md` and `packages/database-viewer/CHANGELOG.md` for details
- `database-viewer` migrated to self-contained i18n with public package API
