-- パッチ039：会議モード（全体会議・フェーズ3）
--   ・pjb_meetings          … 会議1回ぶん。終了したときの全案件の状態を、snapshot（JSON）に保存する
--   ・pjb_meeting_decisions … 会議で決めたこと（決定事項・責任者・期限・完了）
--   既存のテーブルには手を加えません（何度実行しても安全です）。

CREATE TABLE IF NOT EXISTS pjb_meetings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  held_on DATE NOT NULL DEFAULT CURRENT_DATE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,                       -- 空＝開催中
  started_by TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  snapshot JSONB                               -- 終了時の、案件・リスクの状態。次回の「前回からの変化」の元になる
);
CREATE INDEX IF NOT EXISTS idx_pjb_meetings_held ON pjb_meetings(held_on DESC);

CREATE TABLE IF NOT EXISTS pjb_meeting_decisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID REFERENCES pjb_meetings(id) ON DELETE SET NULL,
  project_id UUID REFERENCES pjb_projects(id) ON DELETE CASCADE,   -- 空＝特定の案件に紐づかない決定
  risk_id UUID REFERENCES pjb_risks(id) ON DELETE SET NULL,
  decision TEXT NOT NULL,
  owner TEXT NOT NULL DEFAULT '',
  due_date DATE,
  done BOOLEAN NOT NULL DEFAULT false,
  done_at TIMESTAMPTZ,
  author TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pjb_meeting_decisions_project ON pjb_meeting_decisions(project_id, done);
CREATE INDEX IF NOT EXISTS idx_pjb_meeting_decisions_meeting ON pjb_meeting_decisions(meeting_id);

ALTER TABLE pjb_meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE pjb_meeting_decisions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "authenticated full access" ON pjb_meetings;
DROP POLICY IF EXISTS "authenticated full access" ON pjb_meeting_decisions;
CREATE POLICY "authenticated full access" ON pjb_meetings FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "authenticated full access" ON pjb_meeting_decisions FOR ALL TO authenticated USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';
