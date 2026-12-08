-- パッチ037：リスク管理（全体会議・フェーズ1）
--   ・pjb_risks に、重要度・分類・現状・影響範囲・対応方針・ネクストアクション・判断が必要な事項などを追加
--   ・pjb_risk_logs（対応履歴）を新設。最新状況は pjb_risks、過去の経緯は pjb_risk_logs に分けて持つ
--   既存のリスクは1件も消しません。重要度は「空（未評価）」のまま、最初の会議で付けます。
--   何度実行しても安全です。

-- 1) リスクの項目を追加
ALTER TABLE pjb_risks ADD COLUMN IF NOT EXISTS severity TEXT NOT NULL DEFAULT '';          -- S／A／B／C（空＝未評価）
ALTER TABLE pjb_risks ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT '';          -- 分類（設計・施工・行政・予算…）
ALTER TABLE pjb_risks ADD COLUMN IF NOT EXISTS current_state TEXT NOT NULL DEFAULT '';     -- 現状
ALTER TABLE pjb_risks ADD COLUMN IF NOT EXISTS impact TEXT NOT NULL DEFAULT '';            -- 影響範囲
ALTER TABLE pjb_risks ADD COLUMN IF NOT EXISTS response_policy TEXT NOT NULL DEFAULT '';   -- 対応方針
ALTER TABLE pjb_risks ADD COLUMN IF NOT EXISTS next_action TEXT NOT NULL DEFAULT '';       -- ネクストアクション
ALTER TABLE pjb_risks ADD COLUMN IF NOT EXISTS decision_needed TEXT NOT NULL DEFAULT '';   -- 判断が必要な事項（空でなければ「判断待ち」）
ALTER TABLE pjb_risks ADD COLUMN IF NOT EXISTS decision_owner TEXT NOT NULL DEFAULT '';    -- 判断者（GM・MG・経営陣など）
ALTER TABLE pjb_risks ADD COLUMN IF NOT EXISTS affects_open BOOLEAN NOT NULL DEFAULT false; -- 開業への影響
ALTER TABLE pjb_risks ADD COLUMN IF NOT EXISTS registered_on DATE DEFAULT CURRENT_DATE;    -- 発生・登録日
ALTER TABLE pjb_risks ADD COLUMN IF NOT EXISTS last_progress_at TIMESTAMPTZ DEFAULT now(); -- 最後に進展があった日時

-- 既存のリスクの初期値（すでに入っているものには触れません）
UPDATE pjb_risks SET registered_on = created_at::date WHERE registered_on IS NULL;
UPDATE pjb_risks SET last_progress_at = COALESCE(resolved_at, created_at) WHERE last_progress_at IS NULL;
UPDATE pjb_risks SET current_state = detail WHERE current_state = '' AND COALESCE(detail, '') <> '';

-- 2) 対応履歴（追記のみ。上書きしない）
CREATE TABLE IF NOT EXISTS pjb_risk_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  risk_id UUID NOT NULL REFERENCES pjb_risks(id) ON DELETE CASCADE,
  logged_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  author TEXT NOT NULL DEFAULT '',
  entry_type TEXT NOT NULL DEFAULT 'メモ',   -- 登録／メモ／状態変更／重要度変更／期限変更／担当変更／内容更新／決定／解決
  body TEXT NOT NULL DEFAULT '',
  before_value TEXT NOT NULL DEFAULT '',
  after_value TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_pjb_risk_logs_risk ON pjb_risk_logs(risk_id, logged_at DESC);

ALTER TABLE pjb_risk_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "authenticated full access" ON pjb_risk_logs;
CREATE POLICY "authenticated full access" ON pjb_risk_logs FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- 既存のリスクに、「登録」の履歴を1行ずつ入れる（履歴がまだないものだけ）
INSERT INTO pjb_risk_logs (risk_id, logged_at, entry_type, body)
SELECT r.id, r.created_at, '登録', r.title
FROM pjb_risks r
WHERE NOT EXISTS (SELECT 1 FROM pjb_risk_logs l WHERE l.risk_id = r.id);

NOTIFY pgrst, 'reload schema';
