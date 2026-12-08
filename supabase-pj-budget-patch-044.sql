-- パッチ044：メンバー（個人の名前）の登録（再設計 Phase 7 の第1段階）
--   ・pjb_members              … アプリを使う人の名前。PINで入ったあとに、自分の名前を一覧から選ぶ
--   ・pjb_activity_log.actor_name … 操作履歴に「誰が操作したか」を残す列
-- 既存のテーブル・データは変更しません（追加のみ）。何度実行しても安全です。
-- ※ 権限（役割）の強制はまだ行いません。role は将来のための置き場で、今はすべて「全部可」です。

CREATE TABLE IF NOT EXISTS pjb_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,                       -- 表示する名前（履歴・更新者に残る）
  email TEXT,                               -- 連絡用（任意。ログインには使わない）
  role TEXT NOT NULL DEFAULT 'all',         -- 将来の役割の置き場。今はすべて all（全部可）
  active BOOLEAN NOT NULL DEFAULT TRUE,     -- 退職・異動などは、削除せず無効にする（履歴の名前を残すため）
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS pjb_members_name_uniq ON pjb_members (name);

ALTER TABLE pjb_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "authenticated full access" ON pjb_members;
CREATE POLICY "authenticated full access" ON pjb_members FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE pjb_activity_log ADD COLUMN IF NOT EXISTS actor_name TEXT;
