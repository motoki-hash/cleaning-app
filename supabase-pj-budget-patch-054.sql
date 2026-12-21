-- ============================================================================
-- PJ予算管理アプリ 054
-- 内容: 概算スケジュールの「1ヶ月目の開始日（基準日）」を、版ごとに持てるようにする
--   （これまでは案件で1つで、ある版で開始日を変えると、複製したほかの版にも反映されていた）
--   ・既存の版には、今の案件の基準日をそのまま入れるので、見た目は変わりません
--   ・列を追加したときだけ、今の基準日を各版にコピーします（2回目以降の実行では何も変わりません）
--   ・追加のみです。案件の基準日（pjb_projects.schedule_base_date）は、そのまま残ります
--
-- 適用方法: Supabase Dashboard（PJ予算管理のプロジェクト）の SQL Editor で、この内容を実行してください。
-- 元に戻す: ALTER TABLE pjb_schedules DROP COLUMN base_date;
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'pjb_schedules' AND column_name = 'base_date'
  ) THEN
    ALTER TABLE pjb_schedules ADD COLUMN base_date DATE;   -- 1ヶ月目の開始日（基準日）。空＝案件の設定を使う

    UPDATE pjb_schedules s
    SET base_date = p.schedule_base_date
    FROM pjb_projects p
    WHERE p.id = s.project_id AND s.kind = 'rough' AND p.schedule_base_date IS NOT NULL;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
