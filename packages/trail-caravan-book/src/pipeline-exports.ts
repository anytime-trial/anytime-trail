// pipeline / service 層の公開面。取り込みを実行するホスト (vscode-trail-extension / trail-server) だけが import する。
// DB 読み取りだけが必要な thin client (mcp-trail 等) は root もしくは `./query` を使うこと。
//
// ここには値 (value) のみ置く。型は root の index.ts が `export type` で再公開しており
// (型は erase され runtime 汚染しないため)、型のみ必要な consumer は root のままでよい。

export { PipelineRunLedger } from './pipeline/PipelineRunLedger';
export {
  createPipelineRunLedgerFactory,
  type CreatePipelineRunLedgerFactoryOptions,
} from './pipeline/createPipelineRunLedgerFactory';
export { CaravanBookService, defaultStatePath } from './service/CaravanBookService';
export { CaravanDbSession } from './service/CaravanDbSession';
export { runCaravanBookPipeline } from './service/defaultCaravanBookPipelineRunner';
