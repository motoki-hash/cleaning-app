-- パッチ050：マネーフォワード クラウド請求書の取り込み
--   ・pjb_mf_billings … マネーフォワードの請求書の「読み取り専用の写し」（取り込み箱）。案件に割り当てるまで、売上請求には入らない
--   ・pjb_sales_invoices に mf_billing_id を追加 … マネーフォワードから取り込んだ売上請求の目印（空なら手入力）
-- 追加だけです。既存のテーブル・データ・計算は変わりません。何度実行しても安全です。
-- 実行場所：PJ予算管理のSupabase（ilurx… で始まるプロジェクト）。「BNSホテル運営管理WEBアプリ」ではありません。
-- 前提：パッチ048・049が実行済みであること。

-- ① 請求書の写し（取り込み箱）
CREATE TABLE IF NOT EXISTS pjb_mf_billings (
  mf_id TEXT PRIMARY KEY,                          -- マネーフォワード側の請求書ID
  billing_number TEXT NOT NULL DEFAULT '',         -- 請求書番号
  title TEXT NOT NULL DEFAULT '',                  -- 件名
  memo TEXT NOT NULL DEFAULT '',                   -- メモ（請求書コードを貼る場所）
  note TEXT NOT NULL DEFAULT '',                   -- 備考
  partner_name TEXT NOT NULL DEFAULT '',           -- 取引先名
  billing_date DATE,                               -- 請求日
  due_date DATE,                                   -- 支払期日
  sales_date DATE,                                 -- 売上日
  amount_excl NUMERIC NOT NULL DEFAULT 0,          -- 税抜（小計）
  amount_incl NUMERIC NOT NULL DEFAULT 0,          -- 税込（合計）
  payment_status TEXT NOT NULL DEFAULT '',         -- 入金済み／未設定
  mf_updated_at TIMESTAMPTZ,                       -- マネーフォワード側の更新日時
  project_id UUID REFERENCES pjb_projects(id) ON DELETE SET NULL,   -- 割り当てた案件（空＝取り込み箱）
  assign_source TEXT NOT NULL DEFAULT '',          -- '' ／ 'code'（請求書コードで自動）／ 'manual'（人が割り当て）
  ignored BOOLEAN NOT NULL DEFAULT false,          -- 「対象外」にした請求書
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pjb_mf_billings_project ON pjb_mf_billings(project_id);

ALTER TABLE pjb_mf_billings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "authenticated full access" ON pjb_mf_billings;
CREATE POLICY "authenticated full access" ON pjb_mf_billings FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- ② 売上請求に、マネーフォワードから取り込んだ目印
ALTER TABLE pjb_sales_invoices ADD COLUMN IF NOT EXISTS mf_billing_id TEXT UNIQUE;

NOTIFY pgrst, 'reload schema';
