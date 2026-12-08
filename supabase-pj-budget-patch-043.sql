-- パッチ043：発注の日付（再設計 Phase 6）
--   ・pjb_orders.need_by      … 発注の必要日（この日までに発注する）
--   ・pjb_orders.delivery_due … 納品の予定日
-- 納品日（delivered_at）・請求期限（invoice_due_date）は、すでにある列を使います。
-- 既存のテーブル・データは変更しません（列の追加のみ）。何度実行しても安全です。

ALTER TABLE pjb_orders ADD COLUMN IF NOT EXISTS need_by DATE;
ALTER TABLE pjb_orders ADD COLUMN IF NOT EXISTS delivery_due DATE;
