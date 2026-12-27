-- 047: 会話エピソードの全文索引を削除する（本体の表は 048 が消す）。
-- FTS5 の無い SQLite ビルドでは仮想表を DROP できないため、048 と分けて requiresFts5 で登録する。
-- contentless なので、本体の表が先に消えていても DROP できる。
DROP TABLE IF EXISTS caravan_episodes_fts;
