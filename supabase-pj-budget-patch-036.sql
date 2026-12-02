-- パッチ036：全体会議で、案件を追うか・追わないかを、案件ごとに決められるようにする
--   ・pjb_projects に meeting_mode を追加（空＝自動／on＝いつも追う／off＝追わない）
--   自動のとき：進行中・未着手・保留の案件は出る。完了の案件は、開いているリスク・ペンディングがあるときだけ出る。
--   既存のデータには手を加えません（何度実行しても安全です）。
ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS meeting_mode TEXT NOT NULL DEFAULT '';
NOTIFY pgrst, 'reload schema';
