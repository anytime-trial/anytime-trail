/**
 * 059 で廃止した、論点への回答の表の DDL（廃止時点の定義）。
 * 059 より前の移行（043・044）と 059 自体のテストが、表のある DB を作るために使う。
 */
export const LEGACY_CREATE_DOCTRINE_POINT_RESOLUTIONS = `CREATE TABLE IF NOT EXISTS caravan_doctrine_point_resolutions (
  id INTEGER PRIMARY KEY,
  judgment_id INTEGER NOT NULL REFERENCES caravan_doctrine_judgments(id) ON DELETE CASCADE,
  point_text TEXT NOT NULL CHECK (length(point_text) > 0),
  answer_text TEXT NOT NULL CHECK (length(answer_text) > 0),
  resolved_at TEXT NOT NULL,
  source_path TEXT CHECK (source_path IS NULL OR length(source_path) > 0),
  UNIQUE (judgment_id, point_text)
) STRICT`;
