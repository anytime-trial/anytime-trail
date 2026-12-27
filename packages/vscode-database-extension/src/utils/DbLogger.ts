import { describeUnknown } from "@anytime-markdown/trail-activity/describeUnknown";
import * as vscode from "vscode";

let channel: vscode.OutputChannel | undefined;

function getChannel(): vscode.OutputChannel {
  channel ??= vscode.window.createOutputChannel("Anytime Database");
  return channel;
}

function ts(): string {
  return new Date().toISOString();
}

export const DbLogger = {
  info(msg: string): void {
    getChannel().appendLine(`[${ts()}] [INFO] ${msg}`);
  },
  warn(msg: string): void {
    getChannel().appendLine(`[${ts()}] [WARN] ${msg}`);
  },
  error(msg: string, err?: unknown): void {
    let detail: string;
    if (err instanceof Error) {
      detail = `\n${err.stack ?? err.message}`;
    } else if (err !== undefined) {
      detail = `: ${describeUnknown(err)}`;
    } else {
      detail = "";
    }
    getChannel().appendLine(`[${ts()}] [ERROR] ${msg}${detail}`);
  },
  debugSql(_meta: unknown): void {
    // 通常は no-op (詳細 SQL ログは off)
  },
  dispose(): void {
    channel?.dispose();
    channel = undefined;
  },
};
