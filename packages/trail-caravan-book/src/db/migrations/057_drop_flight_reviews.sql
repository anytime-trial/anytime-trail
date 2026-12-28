-- 057: 振り返りの表 caravan_flight_reviews を削除する。
--
-- 行を作っていた Stop フックは 2026-12-22 に廃止済みで、読んでいた Flight Record 画面も廃止した。
-- **行が残っている DB でも表ごと消す（戻せない）。** 人とエージェントが書いた自己評価・未解決事項・教訓の候補も消える。
--
-- この表は移行ではなく trail-db の FlightRecordDatabase（廃止）が作っていたので、無い DB もある。
-- 接頭辞を付ける前の名前（flight_reviews）のまま残る DB もあるため、両方を消す。索引は表と一緒に消える。
-- 旧版の拡張が同じ DB を開くと空の表を作り直すが、読み書きする機能は無いので害はない。

DROP TABLE IF EXISTS caravan_flight_reviews;
DROP TABLE IF EXISTS flight_reviews;
