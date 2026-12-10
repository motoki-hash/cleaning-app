-- パッチ046：FFEの請求書（購入先ごとの突合）
--   ・pjb_ffe_invoices … 購入先から届いた請求書。FFEの購入先別の合計と突き合わせて、差額を出す
-- 既存のテーブル・データは変更しません（追加のみ）。何度実行しても安全です。

CREATE TABLE IF NOT EXISTS pjb_ffe_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES pjb_projects(id) ON DELETE CASCADE,
  vendor TEXT NOT NULL,                     -- 購入先（FFEの品目の「購入先」と同じ名前）
  invoice_no TEXT NOT NULL DEFAULT '',      -- 請求書番号
  invoice_date DATE,                        -- 請求日
  amount_incl NUMERIC NOT NULL DEFAULT 0,   -- 請求金額（税込）
  note TEXT NOT NULL DEFAULT '',            -- メモ（送料・値引きなど、差額の理由）
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pjb_ffe_invoices_project ON pjb_ffe_invoices(project_id, vendor);

ALTER TABLE pjb_ffe_invoices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "authenticated full access" ON pjb_ffe_invoices;
CREATE POLICY "authenticated full access" ON pjb_ffe_invoices FOR ALL TO authenticated USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';
