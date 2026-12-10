-- パッチ047：FFEの請求書にPDFを保存する
--   ・pjb_ffe_invoices に file_path（保存先）・file_name（元のファイル名）を追加
-- PDFの保存先は、書類機能と同じ非公開の Storage（pjb-files）の ffe-invoices/ 以下を使います（新しく作る必要はありません）。
-- 既存のテーブル・データは変更しません（追加のみ）。何度実行しても安全です。

ALTER TABLE pjb_ffe_invoices ADD COLUMN IF NOT EXISTS file_path TEXT;
ALTER TABLE pjb_ffe_invoices ADD COLUMN IF NOT EXISTS file_name TEXT;

NOTIFY pgrst, 'reload schema';
