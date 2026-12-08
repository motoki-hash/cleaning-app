-- パッチ041：主要マイルストーン（再設計 Phase 4）
--   ・pjb_milestones … 確認申請・着工・完了検査・引渡し・OPEN など、案件ごとの主要な節目の予定日・基準日・実績日
-- 既存のテーブル・データは変更しません（追加のみ）。何度実行しても安全です。

CREATE TABLE IF NOT EXISTS pjb_milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES pjb_projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                       -- 確認申請／着工／完了検査／引渡し／OPEN／その他
  name TEXT NOT NULL DEFAULT '',            -- 種類が「その他」のときの名前
  planned_date DATE,                        -- 最新の予定日
  baseline_date DATE,                       -- 基準計画（当初）の日付。基準計画にしたときに、予定日から写す
  actual_date DATE,                         -- 実績
  task_id UUID REFERENCES pjb_schedule_tasks(id) ON DELETE SET NULL,   -- 任意：スケジュールの行と結びつける
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pjb_milestones_project ON pjb_milestones(project_id, sort_order);
-- 同じ案件に、同じ種類（その他以外）は1つだけ
CREATE UNIQUE INDEX IF NOT EXISTS uq_pjb_milestones_kind ON pjb_milestones(project_id, kind) WHERE kind <> 'その他';

ALTER TABLE pjb_milestones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "authenticated full access" ON pjb_milestones;
CREATE POLICY "authenticated full access" ON pjb_milestones FOR ALL TO authenticated USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';
