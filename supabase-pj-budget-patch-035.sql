-- パッチ035：スケジュールの版に「確定」の印をつける
--   ・pjb_schedules に is_final（確定版）を追加。案件ごとに、概算スケジュールの1つの版を「確定」にできる
--   ・全体会議の「フェーズ」は、この確定版の、今日の週の工程から自動で決まる
--   既存のデータには手を加えません（何度実行しても安全です）。
ALTER TABLE pjb_schedules ADD COLUMN IF NOT EXISTS is_final BOOLEAN NOT NULL DEFAULT false;
NOTIFY pgrst, 'reload schema';
