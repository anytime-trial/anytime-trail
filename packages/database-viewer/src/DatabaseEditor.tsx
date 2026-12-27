"use client";

import {
  AddIcon,
  applyDatabaseUiThemeVars,
  Box,
  Chip,
  CloseIcon,
  IconButton,
  Stack,
  Tab,
  Tabs,
  Text,
  Tooltip,
} from "./ui";
import { DatabaseI18nProvider, useDatabaseT } from "./i18n/context";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  DatabaseAdapter,
  SchemaInfo,
} from "@anytime-markdown/database-core";
import {
  PaginatedSqlSheetAdapter,
  quoteIdentifier,
} from "@anytime-markdown/database-core";
import { ErdView } from "./ErdView";
import { ResultGrid } from "./ResultGrid";
import { SqlEditorPanel, type SqlEditorPanelHandle, type SqlRunResult } from "./SqlEditorPanel";
import { applyRowLimit } from "./sqlRowLimit";
import { TableTree } from "./TableTree";

export interface DatabaseEditorProps {
  readonly adapter: DatabaseAdapter;
  readonly initialSchema?: SchemaInfo;
  readonly queryMaxRows: number;
  readonly themeMode?: "light" | "dark";
  readonly onMutationExecuted?: () => void;
  /** ツリー最上位に表示するスキーマ / DB 名 (例: "trail_test.db") */
  readonly databaseName?: string;
  readonly locale?: string;
}

const PAGE_SIZES: ReadonlyArray<number> = [25, 50, 100];
const DEFAULT_PAGE_SIZE = 50;
const ERD_TAB_ID = "erd:main";

interface TableTabState {
  readonly id: string;
  /** テーブル選択タブの場合に対応するテーブル名。クエリ / ER 図タブは undefined */
  readonly tableName?: string;
  readonly label: string;
  /** タブの種別 */
  readonly kind: "table" | "query" | "erd";
  /** "table" タブの内側ビュー: "data"=テーブルデータ一覧、"schema"=スキーマ表示 */
  readonly view: "data" | "schema";
  readonly page: number;
  readonly pageSize: number;
  readonly totalRows: number;
  readonly mode: "table" | "query";
  /** タブごとの SQL 入力欄バッファ */
  readonly sql: string;
  // 各タブ専用の SheetAdapter (selectRows 結果 / executeSql 結果を保持。内部状態を mutate する)
  readonly sheetAdapter: PaginatedSqlSheetAdapter;
}

type InnerProps = Omit<DatabaseEditorProps, "locale">;

function createTableTab(
  tableName: string,
  view: TableTabState["view"],
  sheetAdapter: PaginatedSqlSheetAdapter,
): TableTabState {
  return {
    id: tableName,
    tableName,
    label: tableName,
    kind: "table",
    view,
    page: 1,
    pageSize: DEFAULT_PAGE_SIZE,
    totalRows: 0,
    mode: "table",
    sql: `SELECT * FROM ${quoteIdentifier(tableName)} LIMIT ${DEFAULT_PAGE_SIZE};`,
    sheetAdapter,
  };
}

const DatabaseEditorInner: React.FC<Readonly<InnerProps>> = ({
  adapter,
  initialSchema,
  queryMaxRows,
  themeMode,
  onMutationExecuted,
  databaseName,
}) => {
  const t = useDatabaseT("Database");
  const [schema, setSchema] = useState<SchemaInfo | null>(initialSchema ?? null);
  const [tabs, setTabs] = useState<ReadonlyArray<TableTabState>>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const queryTabCounterRef = useRef(0);

  // sheetAdapter インスタンスはタブが生成された時に 1 度作る。useMemo は依存配列に
  // tabs を入れると毎回再生成されてしまうので useRef で保持する。
  const adaptersRef = useRef(new Map<string, PaginatedSqlSheetAdapter>());
  const sqlPanelRef = useRef<SqlEditorPanelHandle | null>(null);

  const updateTab = useCallback(
    (id: string, updater: (tab: TableTabState) => TableTabState) => {
      setTabs((prev) => {
        const next = prev.map((x) => (x.id === id ? updater(x) : x));
        // 何も変わらなければ同じ配列を返し、再描画を起こさない。
        return next.every((x, i) => x === prev[i]) ? prev : next;
      });
    },
    [],
  );

  const setTotalRows = useCallback(
    (id: string, totalRows: number) => {
      updateTab(id, (x) => (x.totalRows === totalRows ? x : { ...x, totalRows }));
    },
    [updateTab],
  );

  useEffect(() => {
    if (!schema) {
      void adapter.listSchema().then(setSchema);
    }
  }, [schema, adapter]);

  // 自前 UI キットのテーマ変数 (--dbv-color-*) を documentElement へ適用する。
  // ResultGrid (SpreadsheetEditor) 非表示時 (ERD タブ等) やポータル先 (Menu/Tooltip) にも
  // 色が届くように、ルートで themeMode に追従して設定する。
  useEffect(() => {
    applyDatabaseUiThemeVars(themeMode === "dark");
  }, [themeMode]);

  const activeTab = tabs.find((x) => x.id === activeTabId) ?? null;

  // テーブル選択: 既存タブにフォーカス、なければ新規追加。
  // selectRows は内部で `SELECT * FROM "<table>" LIMIT ? OFFSET ?` を発行する。
  const handleSelect = useCallback(
    (tableName: string) => {
      setTabs((prev) => {
        const existing = prev.find((x) => x.tableName === tableName);
        if (existing) {
          setActiveTabId(existing.id);
          return prev;
        }
        let sheetAdapter = adaptersRef.current.get(tableName);
        if (!sheetAdapter) {
          sheetAdapter = new PaginatedSqlSheetAdapter({
            databaseAdapter: adapter,
            tableName,
          });
          adaptersRef.current.set(tableName, sheetAdapter);
        }
        const next = createTableTab(tableName, "data", sheetAdapter);
        setActiveTabId(tableName);
        return [...prev, next];
      });
    },
    [adapter],
  );

  // SQL クエリ専用の新規タブを追加する (テーブル名なし、空 SQL から開始)
  const handleAddQueryTab = useCallback(() => {
    queryTabCounterRef.current += 1;
    const id = `query-${queryTabCounterRef.current}`;
    const label = `Query ${queryTabCounterRef.current}`;
    const sheetAdapter = new PaginatedSqlSheetAdapter({
      databaseAdapter: adapter,
      tableName: "",
    });
    adaptersRef.current.set(id, sheetAdapter);
    const next: TableTabState = {
      id,
      label,
      kind: "query",
      view: "data",
      page: 1,
      pageSize: DEFAULT_PAGE_SIZE,
      totalRows: 0,
      mode: "query",
      sql: "",
      sheetAdapter,
    };
    setTabs((prev) => [...prev, next]);
    setActiveTabId(id);
  }, [adapter]);

  // テーブル一覧の右クリック → 該当テーブルのタブを開き、内側を schema view に
  const handleShowSchema = useCallback(
    (tableName: string) => {
      setTabs((prev) => {
        const existing = prev.find((x) => x.tableName === tableName);
        if (existing) {
          return prev.map((x) =>
            x.id === existing.id ? { ...x, view: "schema" as const } : x,
          );
        }
        let sa = adaptersRef.current.get(tableName);
        if (!sa) {
          sa = new PaginatedSqlSheetAdapter({
            databaseAdapter: adapter,
            tableName,
          });
          adaptersRef.current.set(tableName, sa);
        }
        const next = createTableTab(tableName, "schema", sa);
        return [...prev, next];
      });
      setActiveTabId(tableName);
    },
    [adapter],
  );

  // データベーススキーマ右クリック → ER 図タブを生成 (or 既存タブにフォーカス)
  const handleShowErd = useCallback(() => {
    setTabs((prev) => {
      if (prev.some((x) => x.id === ERD_TAB_ID)) {
        setActiveTabId(ERD_TAB_ID);
        return prev;
      }
      // ER タブ用 sheetAdapter (使わないがインタフェース上必要)
      const sa = new PaginatedSqlSheetAdapter({
        databaseAdapter: adapter,
        tableName: "",
      });
      adaptersRef.current.set(ERD_TAB_ID, sa);
      const next: TableTabState = {
        id: ERD_TAB_ID,
        label: "ER図",
        kind: "erd",
        view: "data",
        page: 1,
        pageSize: DEFAULT_PAGE_SIZE,
        totalRows: 0,
        mode: "query",
        sql: "",
        sheetAdapter: sa,
      };
      return [...prev, next];
    });
    setActiveTabId(ERD_TAB_ID);
  }, [adapter]);

  // タブ内の view (data/schema) 切替を immutable に
  const setActiveTabView = useCallback(
    (view: "data" | "schema") => {
      if (!activeTabId) return;
      setTabs((prev) =>
        prev.map((x) => (x.id === activeTabId ? { ...x, view } : x)),
      );
    },
    [activeTabId],
  );

  // データ取得の effect は、タブオブジェクトでなくその中の値に依存させる。
  // 取得結果でタブを更新するたびにタブオブジェクトは作り直されるため、
  // オブジェクトに依存すると「取得 → 更新 → 再取得」が止まらなくなる。
  const tableTab =
    activeTab?.kind === "table" && activeTab.mode === "table" ? activeTab : null;
  const loadTabId = tableTab?.id;
  const loadTableName = tableTab?.tableName;
  const loadView = tableTab?.view;
  const loadPage = tableTab?.page;
  const loadPageSize = tableTab?.pageSize;
  const loadSheetAdapter = tableTab?.sheetAdapter;

  // schema view: カラム情報をグリッドへ注入する
  useEffect(() => {
    if (!loadTabId || !loadTableName || !loadSheetAdapter || loadView !== "schema") return;
    const allTables = [...(schema?.tables ?? []), ...(schema?.views ?? [])];
    const target = allTables.find((x) => x.name === loadTableName);
    if (!target) return;
    loadSheetAdapter.applyQueryResult({
      columns: [
        t("schemaColName"),
        t("schemaColType"),
        t("schemaColNotNull"),
        t("schemaColPk"),
      ],
      rows: target.columns.map((c) => [
        c.name,
        c.type,
        c.notNull ? "✓" : "",
        c.primaryKey ? "✓" : "",
      ]),
      executionTimeMs: 0,
      isMutation: false,
    });
    setTotalRows(loadTabId, target.columns.length);
  }, [loadTabId, loadTableName, loadView, loadSheetAdapter, schema, t, setTotalRows]);

  // data view: タブが開かれた / ページが変わった時に件数と 1 ページぶんを取得する
  useEffect(() => {
    if (!loadTabId || !loadTableName || !loadSheetAdapter || loadView !== "data") return;
    if (loadPage === undefined || loadPageSize === undefined) return;
    // 切り替え後に届いた古い応答で、別の状態を上書きしない。
    let stale = false;
    void adapter
      .countRows(loadTableName)
      .then((n) => {
        if (!stale) setTotalRows(loadTabId, n);
      })
      .catch(() => {
        if (!stale) setTotalRows(loadTabId, 0);
      });
    void loadSheetAdapter.loadPage(loadPage, loadPageSize);
    return () => {
      stale = true;
    };
  }, [
    loadTabId,
    loadTableName,
    loadView,
    loadPage,
    loadPageSize,
    loadSheetAdapter,
    adapter,
    setTotalRows,
  ]);

  const closeTab = useCallback(
    (id: string) => {
      setTabs((prev) => {
        const idx = prev.findIndex((x) => x.id === id);
        if (idx < 0) return prev;
        const next = prev.filter((x) => x.id !== id);
        adaptersRef.current.delete(id);
        if (activeTabId === id) {
          const newActive = next[idx] ?? next[idx - 1] ?? null;
          setActiveTabId(newActive?.id ?? null);
        }
        return next;
      });
    },
    [activeTabId],
  );

  const handleRun = useCallback(
    async (sql: string): Promise<SqlRunResult> => {
      if (!activeTab) {
        return {
          columns: [],
          rows: [],
          executionTimeMs: 0,
          truncated: false,
          error: t("selectTablePrompt"),
        };
      }
      const limited = applyRowLimit(sql, queryMaxRows + 1);
      try {
        const result = await adapter.executeSql(limited);
        const truncated = result.rows.length > queryMaxRows;
        const displayRows = truncated ? result.rows.slice(0, queryMaxRows) : result.rows;
        activeTab.sheetAdapter.applyQueryResult({ ...result, rows: displayRows });
        updateTab(activeTab.id, (x) => ({ ...x, mode: "query" }));
        if (result.isMutation) onMutationExecuted?.();
        return {
          columns: result.columns,
          rows: displayRows,
          executionTimeMs: result.executionTimeMs,
          truncated,
        };
      } catch (e) {
        return {
          columns: [],
          rows: [],
          executionTimeMs: 0,
          truncated: false,
          error: (e as Error).message,
        };
      }
    },
    [activeTab, adapter, queryMaxRows, onMutationExecuted, t, updateTab],
  );

  // テーブルデータグリッドの列ヘッダをダブルクリック → SQL 入力欄のカーソル位置に列名を挿入
  const handleColumnHeaderDoubleClick = useCallback(
    (col: number) => {
      if (!activeTab) return;
      const headers = activeTab.sheetAdapter.getColumnHeaders();
      const name = headers[col];
      if (!name) return;
      // 列名にスペースや特殊記号が含まれる場合はダブルクォートで囲んで安全に
      const ident = /^[A-Za-z_]\w*$/.test(name) ? name : quoteIdentifier(name);
      sqlPanelRef.current?.insertText(ident);
    },
    [activeTab],
  );

  const pagination = useMemo(() => {
    if (activeTab?.mode !== "table") return undefined;
    const tabId = activeTab.id;
    return {
      page: activeTab.page,
      pageSize: activeTab.pageSize,
      totalRows: activeTab.totalRows,
      availablePageSizes: PAGE_SIZES,
      onChange: ({ page: p, pageSize: ps }: { page: number; pageSize: number }) => {
        updateTab(tabId, (x) => ({ ...x, page: p, pageSize: ps }));
      },
    };
  }, [activeTab, updateTab]);

  let activeTabContent: React.ReactNode;
  if (activeTab) {
    if (activeTab.kind === "erd") {
      activeTabContent = <ErdView schema={schema} themeMode={themeMode} />;
    } else {
      activeTabContent = (
        <>
        <SqlEditorPanel
          ref={sqlPanelRef}
          key={activeTab.id}
          value={activeTab.sql}
          onValueChange={(s) => {
            updateTab(activeTab.id, (x) => ({ ...x, sql: s }));
          }}
          onRun={handleRun}
          readOnly={adapter.capabilities.readOnly}
        />
        {activeTab.kind === "table" ? (
          <Box
            style={{
              borderBottom: "1px solid var(--dbv-color-divider)",
              flexShrink: 0,
            }}
          >
            <Tabs
              value={activeTab.view}
              onChange={(v) => setActiveTabView(v as "data" | "schema")}
              style={{ minHeight: 32 }}
            >
              <Tab
                value="data"
                label={t("viewData")}
                style={{ minHeight: 32, paddingTop: 2, paddingBottom: 2 }}
              />
              <Tab
                value="schema"
                label={t("viewSchema")}
                style={{ minHeight: 32, paddingTop: 2, paddingBottom: 2 }}
              />
            </Tabs>
          </Box>
        ) : null}
        <ResultGrid
          adapter={activeTab.sheetAdapter}
          pagination={activeTab.view === "data" ? pagination : undefined}
          themeMode={themeMode}
          onColumnHeaderDoubleClick={handleColumnHeaderDoubleClick}
          visibleRowCount={activeTab.pageSize}
        />
        </>
      );
    }
  } else {
    activeTabContent = (
      <Stack
      spacing={2}
      style={{ flexGrow: 1, minHeight: 0, overflow: "auto", padding: 16 }}
    >
      <SqlEditorPanel
        onRun={handleRun}
        readOnly={adapter.capabilities.readOnly}
        disabled
      />
      <Text color="text.secondary" style={{ textAlign: "center", display: "block" }}>
        {t("selectTablePrompt")}
      </Text>
      </Stack>
    );
  }

  return (
    <Stack direction="row" style={{ height: "100%", overflow: "hidden" }}>
      <Box
        style={{
          width: 280,
          flexShrink: 0,
          borderRight: "1px solid var(--dbv-color-divider)",
          display: "flex",
          flexDirection: "column",
          minHeight: 0,
        }}
      >
        <TableTree
          schema={schema}
          selected={activeTabId}
          onSelect={handleSelect}
          onShowSchema={handleShowSchema}
          onShowErd={handleShowErd}
          databaseName={databaseName}
        />
      </Box>
      <Stack style={{ flexGrow: 1, minWidth: 0, minHeight: 0, overflow: "hidden" }}>
        <Stack
          direction="row"
          alignItems="center"
          spacing={1}
          style={{ padding: 8, flexShrink: 0 }}
        >
          {adapter.capabilities.readOnly ? (
            <Chip size="small" label="read-only" />
          ) : null}
        </Stack>
        {tabs.length > 0 ? (
          <Box
            style={{
              borderBottom: "1px solid var(--dbv-color-divider)",
              flexShrink: 0,
              display: "flex",
              alignItems: "center",
            }}
          >
            <Tabs
              value={activeTabId ?? false}
              onChange={(v) => setActiveTabId(v)}
            >
              {tabs.map((tab) => (
                <Tab
                  key={tab.id}
                  value={tab.id}
                  label={
                    <Stack direction="row" alignItems="center" spacing={0.5}>
                      <span>{tab.label}</span>
                      <IconButton
                        size="small"
                        aria-label={t("tabClose")}
                        onClick={(e) => {
                          e.stopPropagation();
                          closeTab(tab.id);
                        }}
                        style={{ padding: 2 }}
                      >
                        <CloseIcon fontSize={14} />
                      </IconButton>
                    </Stack>
                  }
                  style={{ minHeight: 36, paddingTop: 4, paddingBottom: 4 }}
                />
              ))}
            </Tabs>
            <Tooltip title={t("tabAddQuery")}>
              <IconButton
                size="small"
                onClick={handleAddQueryTab}
                aria-label={t("tabAddQuery")}
                style={{ marginLeft: 4, marginRight: 4 }}
              >
                <AddIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </Box>
        ) : null}
        {activeTabContent}
      </Stack>
    </Stack>
  );
};

export const DatabaseEditor: React.FC<Readonly<DatabaseEditorProps>> = ({ locale, ...rest }) => (
  <DatabaseI18nProvider locale={locale}>
    <DatabaseEditorInner {...rest} />
  </DatabaseI18nProvider>
);
