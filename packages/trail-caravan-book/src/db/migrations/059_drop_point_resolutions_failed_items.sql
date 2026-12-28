-- 059: 論点への回答の表 caravan_doctrine_point_resolutions と、取り込みの失敗・警告の表 caravan_failed_items を削除する。
--
-- 前者を元にした「解消済み / 未解消」の区別と、後者を元にした警告の件数は、MCP の出力ごと廃止した。
-- 回答は log.md に残り、ゲート（evaluate_doctrine_gate）は log.md を直接読むので、この表を使わない。
-- 取り込みの警告と失敗は、取り込みのログにだけ出す。
-- **行が残っている DB でも表ごと消す（戻せない）。**
--
-- caravan_doctrine_point_resolutions は移行ではなく取り込みが作っていたので、無い DB もある。
-- 接頭辞を付ける前の名前（doctrine_point_resolutions）のまま残る DB もあるため、両方を消す。索引は表と一緒に消える。
-- 旧版の拡張が同じ DB を開くと、論点の回答の表は空で作り直され、失敗の記録は「表が無い」で取り込みが失敗する。
-- 新旧の版で同じ DB を使い続けない。

DROP TABLE IF EXISTS caravan_doctrine_point_resolutions;
DROP TABLE IF EXISTS doctrine_point_resolutions;
DROP TABLE IF EXISTS caravan_failed_items;
