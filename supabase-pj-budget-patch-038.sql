-- パッチ038：全体進捗（全体会議・フェーズ2）
--   ・pjb_projects に「当初OPEN日」を追加（画面の「現在の見込みで固定」ボタンで入れます。あとから編集できます）
--   ・pjb_status_updates に「ネクストアクション」を追加
--   既存のデータには手を加えません（何度実行しても安全です）。

ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS baseline_open_date DATE;                          -- 当初OPEN日
ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS baseline_open_set_at TIMESTAMPTZ;                 -- 当初OPEN日を固定・変更した日時
ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS baseline_open_note TEXT NOT NULL DEFAULT '';      -- 固定した理由・メモ
ALTER TABLE pjb_status_updates ADD COLUMN IF NOT EXISTS next_action TEXT NOT NULL DEFAULT '';       -- その週のネクストアクション

NOTIFY pgrst, 'reload schema';
