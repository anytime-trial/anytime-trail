-- 053: 受入台帳の表 caravan_acceptance_records を削除する。
--
-- 書き込みは HTTP API からだけで、記録が 1 件も無いまま使われていなかったため、API ごと廃止した。
-- 行が残っている DB でも表ごと消す（戻せない）。
--
-- この表は移行ではなく trail-db の FlightRecordDatabase が作っていたので、無い DB もある。
-- 接頭辞を付ける前の名前（acceptance_records）のまま残る DB もあるため、両方を消す。索引は表と一緒に消える。
-- 旧版の拡張が同じ DB を開くと空の表を作り直すが、読み書きする機能は無いので害はない。

DROP TABLE IF EXISTS caravan_acceptance_records;
DROP TABLE IF EXISTS acceptance_records;
