-- パッチ048：売上の計上月・計上状態と、売上請求（分割請求・入金）の記録
--   ・pjb_projects に、引渡日・計上状態（予定／確定）・確定した日時と人・確定時の売上と原価・確定の理由を追加
--   ・pjb_sales_invoices … 売上側の請求書（1案件に複数＝分割請求OK）。入金日・入金額・請求書PDFの場所も持つ
-- 既存のテーブル・データは変更しません（列とテーブルの追加のみ。既存の案件は、計上状態が「予定」になります）。
-- 何度実行しても安全です。

-- ① 案件に、計上の情報を追加
ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS handover_date DATE;                              -- 完了・引渡日
ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS recognition_status TEXT NOT NULL DEFAULT '予定';   -- 予定／確定
ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS recognized_at TIMESTAMPTZ;                        -- 計上確定した日時
ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS recognized_by TEXT;                               -- 確定した人
ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS recognition_note TEXT;                            -- 確認項目が残ったまま確定したときの理由
ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS recognized_sales NUMERIC;                         -- 確定した時点のBNS売上（確定後の変更に気づくため）
ALTER TABLE pjb_projects ADD COLUMN IF NOT EXISTS recognized_cost NUMERIC;                          -- 確定した時点のBNS原価予定

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pjb_projects_recognition_status_check') THEN
    ALTER TABLE pjb_projects ADD CONSTRAINT pjb_projects_recognition_status_check CHECK (recognition_status IN ('予定', '確定'));
  END IF;
END $$;

-- ② 売上請求（分割請求を含む）
CREATE TABLE IF NOT EXISTS pjb_sales_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES pjb_projects(id) ON DELETE CASCADE,
  sales_item_id UUID REFERENCES pjb_sales_items(id) ON DELETE SET NULL,   -- どの売上項目の請求か（任意）
  invoice_no TEXT NOT NULL DEFAULT '',          -- 請求書番号
  invoice_date DATE,                            -- 請求日
  amount_excl NUMERIC NOT NULL DEFAULT 0,       -- 税抜
  amount_incl NUMERIC NOT NULL DEFAULT 0,       -- 税込
  due_date DATE,                                -- 入金予定日
  received_at DATE,                             -- 入金日
  received_amount NUMERIC,                      -- 入金額
  file_path TEXT,                               -- 請求書PDF（Storage pjb-files）
  file_name TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pjb_sales_invoices_project ON pjb_sales_invoices(project_id, invoice_date);

ALTER TABLE pjb_sales_invoices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "authenticated full access" ON pjb_sales_invoices;
CREATE POLICY "authenticated full access" ON pjb_sales_invoices FOR ALL TO authenticated USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';
