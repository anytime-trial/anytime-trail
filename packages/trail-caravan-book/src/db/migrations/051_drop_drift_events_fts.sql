-- 051: ドリフトイベントの全文索引を削除する。検索する経路が無く、本体の表も 052 で消えるため。
DROP TABLE IF EXISTS caravan_drift_events_fts;
