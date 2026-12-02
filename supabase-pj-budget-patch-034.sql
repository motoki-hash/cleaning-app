-- パッチ034：全体会議ページ（案件ごとの週次の更新・リスク／ペンディング）
--   ・pjb_status_updates … 案件ごとの週次の更新（フェーズ・状態・ひと言）。上書きせず、日付つきで積み上げる
--   ・pjb_risks          … リスク／ペンディングを1件ずつ（担当・期限・状態）。解決したら閉じる
--   既存のテーブルには手を加えません（何度実行しても安全です）。

CREATE TABLE IF NOT EXISTS pjb_status_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES pjb_projects(id) ON DELETE CASCADE,
  phase TEXT NOT NULL DEFAULT '',          -- 企画・設計／見積・契約／工事／検査・OPEN準備／OPEN済・是正
  health TEXT NOT NULL DEFAULT '順調',      -- 順調／注意／遅れ
  body TEXT NOT NULL DEFAULT '',           -- ひと言
  author TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pjb_status_updates_project ON pjb_status_updates(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS pjb_risks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES pjb_projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'リスク',      -- リスク／ペンディング
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL DEFAULT '',
  due_date DATE,
  status TEXT NOT NULL DEFAULT '対応中',    -- 対応中／回答待ち／解決
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_pjb_risks_project ON pjb_risks(project_id, status);

ALTER TABLE pjb_status_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE pjb_risks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "authenticated full access" ON pjb_status_updates;
DROP POLICY IF EXISTS "authenticated full access" ON pjb_risks;
CREATE POLICY "authenticated full access" ON pjb_status_updates FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "authenticated full access" ON pjb_risks FOR ALL TO authenticated USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';
