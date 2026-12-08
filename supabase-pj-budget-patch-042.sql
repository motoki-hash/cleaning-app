-- パッチ042：リスクの対象（再設計 Phase 5）
--   ・pjb_risk_links … リスクが、どの工程・マイルストーン・発注・追加工事・VE・予算項目・FFE・行政対応・支払・投資家請求に関わるか
--   リスクに対象を結びつけるのは任意です（結びつけなくても、これまでどおり登録できます）。
-- 既存のテーブル・データは変更しません（追加のみ）。何度実行しても安全です。

CREATE TABLE IF NOT EXISTS pjb_risk_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  risk_id UUID NOT NULL REFERENCES pjb_risks(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('task', 'milestone', 'order', 'change', 've', 'budget', 'ffe', 'admin', 'payment', 'investor')),
  target_id UUID,                         -- 対象の行のID。対象の表は種類ごとに違うため、外部キーにはしない（対象が消えても、ラベルは残る）。行政対応など、行がないものは空
  label TEXT NOT NULL DEFAULT '',         -- 結びつけた時点の名前（例：「工事　解体」）
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pjb_risk_links_risk ON pjb_risk_links(risk_id);
CREATE INDEX IF NOT EXISTS idx_pjb_risk_links_target ON pjb_risk_links(target_type, target_id);

ALTER TABLE pjb_risk_links ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "authenticated full access" ON pjb_risk_links;
CREATE POLICY "authenticated full access" ON pjb_risk_links FOR ALL TO authenticated USING (true) WITH CHECK (true);

NOTIFY pgrst, 'reload schema';
