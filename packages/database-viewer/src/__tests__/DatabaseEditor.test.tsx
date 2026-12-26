import { act, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import type {
  DatabaseAdapter,
  QueryResult,
  SchemaInfo,
} from "@anytime-markdown/database-core";

import { DatabaseEditor } from "../DatabaseEditor";

// グリッド本体は canvas を使う別パッケージの責務。ここではデータ取得の回数と SQL だけを見る。
jest.mock("../ResultGrid", () => ({
  ResultGrid: () => null,
}));

const SCHEMA: SchemaInfo = {
  tables: [
    {
      name: "users",
      columns: [{ name: "id", type: "INTEGER", notNull: true, primaryKey: true }],
    },
    { name: 'odd"name', columns: [] },
  ],
  views: [],
};

const EMPTY_RESULT: QueryResult = {
  columns: ["id"],
  rows: [],
  executionTimeMs: 0,
  isMutation: false,
};

function makeAdapter(): jest.Mocked<Required<Pick<DatabaseAdapter, "listSchema" | "selectRows" | "countRows" | "executeSql">>> & DatabaseAdapter {
  return {
    id: "sqlite-remote",
    displayName: "fake",
    capabilities: { readOnly: false, canTransactionalSave: true, canExportBytes: false },
    listSchema: jest.fn().mockResolvedValue(SCHEMA),
    selectRows: jest.fn().mockResolvedValue(EMPTY_RESULT),
    countRows: jest.fn().mockResolvedValue(3),
    executeSql: jest.fn().mockResolvedValue(EMPTY_RESULT),
  };
}

/** 保留中の Promise と、それが引き起こす再描画・effect を数巡ぶん流す。 */
async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

function renderEditor(adapter: DatabaseAdapter) {
  return render(
    <DatabaseEditor adapter={adapter} initialSchema={SCHEMA} queryMaxRows={10} locale="ja" />,
  );
}

describe("DatabaseEditor", () => {
  it("テーブルを開いたとき、件数取得と行取得を 1 回ずつしか発行しない", async () => {
    const adapter = makeAdapter();
    renderEditor(adapter);
    fireEvent.click(screen.getByText("users"));
    await settle();
    expect(adapter.countRows).toHaveBeenCalledTimes(1);
    expect(adapter.selectRows).toHaveBeenCalledTimes(1);
    expect(adapter.selectRows).toHaveBeenCalledWith({ table: "users", limit: 50, offset: 0 });
  });

  it("スキーマ表示へ切り替えても再描画が止まる", async () => {
    const adapter = makeAdapter();
    renderEditor(adapter);
    fireEvent.click(screen.getByText("users"));
    await settle();
    fireEvent.click(screen.getByText("スキーマ"));
    await settle();
    // データ表示へ戻すと 1 回だけ取り直す
    fireEvent.click(screen.getByText("データ"));
    await settle();
    expect(adapter.countRows).toHaveBeenCalledTimes(2);
    expect(adapter.selectRows).toHaveBeenCalledTimes(2);
  });

  it("DDL を実行するとき LIMIT を付け足さない", async () => {
    const adapter = makeAdapter();
    renderEditor(adapter);
    fireEvent.click(screen.getByText("users"));
    await settle();
    const textarea = document.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "CREATE TABLE t(a)" } });
    await act(async () => {
      fireEvent.click(screen.getByText("実行"));
    });
    await settle();
    expect(adapter.executeSql).toHaveBeenCalledWith("CREATE TABLE t(a)");
  });

  it("SELECT を実行するとき queryMaxRows + 1 の LIMIT を付ける", async () => {
    const adapter = makeAdapter();
    renderEditor(adapter);
    fireEvent.click(screen.getByText("users"));
    await settle();
    const textarea = document.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "SELECT * FROM users;" } });
    await act(async () => {
      fireEvent.click(screen.getByText("実行"));
    });
    await settle();
    expect(adapter.executeSql).toHaveBeenCalledWith("SELECT * FROM users LIMIT 11");
  });

  it("引用符を含むテーブル名は、入力欄の初期 SQL で二重化される", async () => {
    const adapter = makeAdapter();
    renderEditor(adapter);
    fireEvent.click(screen.getByText('odd"name'));
    await settle();
    const textarea = document.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea.value).toBe('SELECT * FROM "odd""name" LIMIT 50;');
  });
});
