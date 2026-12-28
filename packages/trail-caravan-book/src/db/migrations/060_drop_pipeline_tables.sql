-- 060: 取り込みの実行の記録 3 表（caravan_pipeline_run_logs・caravan_pipeline_runs・caravan_pipeline_state）を削除する。
--
-- 実行の台帳・ログの DB 保存・停止の監視と、それを元にした MCP の応答の時点（meta.asOf）・
-- 取り込み停止の申告（ingest_error）は、出力ごと廃止した。ログはファイルと出力チャネルにだけ出す。
-- 不具合履歴の再開位置は、取り込み済みの caravan_bug_fixes から求めるので、この表を使わない。
-- **行が残っている DB でも表ごと消す（戻せない）。**
--
-- caravan_pipeline_run_logs は caravan_pipeline_runs を参照するので、先に消す。索引は表と一緒に消える。
-- 旧版の拡張が同じ DB を開くと、取り込みが「表が無い」で失敗する。新旧の版で同じ DB を使い続けない。

DROP TABLE IF EXISTS caravan_pipeline_run_logs;
DROP TABLE IF EXISTS caravan_pipeline_runs;
DROP TABLE IF EXISTS caravan_pipeline_state;
