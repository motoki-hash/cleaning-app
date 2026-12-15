-- パッチ052：案件の画像の「表示する位置」を保存する列を追加
--   ・pjb_projects に image_pos（画像のどこを見せるか。例：「50 20」＝ 左右の真ん中、上から20%）を追加
--   ・空欄のときは、これまでどおり、真ん中で表示します
-- 追加のみです。既存のテーブル・データ・計算は変わりません。何度実行しても安全です。
-- 実行場所：PJ予算管理のSupabase（ilurx… で始まるプロジェクト）。「BNSホテル運営管理WEBアプリ」ではありません。

ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS image_pos TEXT;   -- 画像の表示位置（「x y」の割合。例：50 20）

NOTIFY pgrst, 'reload schema';
