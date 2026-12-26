import * as vscode from "vscode";
import type { BetterSqlite3Adapter } from "@anytime-markdown/database-core/BetterSqlite3Adapter";

export class DatabaseDocument implements vscode.CustomDocument {
  constructor(
    public readonly uri: vscode.Uri,
    public readonly adapter: BetterSqlite3Adapter,
  ) {}

  async dispose(): Promise<void> {
    await this.adapter.dispose();
  }
}
