-- パッチ040：基準計画と工程の実績（再設計 Phase 3）
--   ・pjb_baselines     … 当初の基準の履歴（当初OPEN日・基準にしたスケジュールの版）。上書きせず、新しい行を足して、前の行に「終了」を付ける
--   ・pjb_task_actuals  … 工程の実績日（開始・完了）。スケジュールの行（工程）ごとに1件
--   ・pjb_projects.actual_open_date … 実際のOPEN日
-- 既存のテーブル・データは変更しません（列を1つ足すだけ）。何度実行しても安全です。

CREATE TABLE IF NOT EXISTS pjb_baselines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES pjb_projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('open', 'schedule')),
  open_date DATE,                                  -- kind='open'：当初OPEN日
  schedule_id UUID,                                -- kind='schedule'：基準にした版（版を消しても履歴は残すため、外部キーにはしない）
  snapshot JSONB,                                  -- kind='schedule'：基準にした時点の版・工程・バー
  label TEXT NOT NULL DEFAULT '',                  -- 例：移行時点の基準計画
  note TEXT NOT NULL DEFAULT '',                   -- 固定した理由・見直した理由
  set_by TEXT NOT NULL DEFAULT '',
  set_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  superseded_at TIMESTAMPTZ                        -- 空＝いまの基準。入ると、新しい基準に置き換わった（履歴として残る）
);
CREATE INDEX IF NOT EXISTS idx_pjb_baselines_project ON pjb_baselines(project_id, kind, set_at DESC);
-- 「いまの基準」は、案件ごと・種類ごとに1つだけ
CREATE UNIQUE INDEX IF NOT EXISTS uq_pjb_baselines_current ON pjb_baselines(project_id, kind) WHERE superseded_at IS NULL;

CREATE TABLE IF NOT EXISTS pjb_task_actuals (
  task_id UUID PRIMARY KEY REFERENCES pjb_schedule_tasks(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES pjb_projects(id) ON DELETE CASCADE,
  actual_start DATE,
  actual_end DATE,
  note TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pjb_task_actuals_project ON pjb_task_actuals(project_id);

ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS actual_open_date DATE;

-- すでに固定してある当初OPEN日（パッチ038・全体進捗の「固定」）を、履歴の最初の1件として写す。まだ固定していなければ、何も入りません
INSERT INTO pjb_baselines (project_id, kind, open_date, label, note, set_by, set_at)
SELECT p.id, 'open', p.baseline_open_date, '移行時点の基準計画', COALESCE(p.baseline_open_note, ''), '', COALESCE(p.baseline_open_set_at, now())
FROM pjb_projects p
WHERE p.baseline_open_date IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM pjb_baselines b WHERE b.project_id = p.id AND b.kind = 'open');

ALTER TABLE pjb_baselines ENABLE ROW LEVEL SECURITY;
ALTER TABLE pjb_task_actuals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "authenticated full access" ON pjb_baselines;
DROP POLICY IF EXISTS "authenticated full access" ON pjb_task_actuals;
CREATE POLICY "authenticated full access" ON pjb_baselines FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "authenticated full access" ON pjb_task_actuals FOR ALL TO authenticated USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';
