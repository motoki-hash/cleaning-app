-- パッチ051：案件に、ホテル名・物件名・画像を追加
--   ・pjb_projects に hotel_name（ホテル名）・property_name（物件名）・image_path（案件の画像。Storage pjb-files の場所）を追加
--   ・住所（address）と運営会社（operator_name）は、すでにある列を、概要の画面からも入力できるようにするだけです（変更なし）
-- 追加のみです。既存のテーブル・データ・計算は変わりません。何度実行しても安全です。
-- 実行場所：PJ予算管理のSupabase（ilurx… で始まるプロジェクト）。「BNSホテル運営管理WEBアプリ」ではありません。

ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS hotel_name TEXT;      -- ホテル名（例：illi Hotels Shibuya）
ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS property_name TEXT;   -- 物件名（例：○○ビル）
ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS image_path TEXT;      -- 案件の画像（Storage pjb-files の中の場所）

NOTIFY pgrst, 'reload schema';
