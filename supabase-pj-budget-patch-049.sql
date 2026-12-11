-- パッチ049：マネーフォワード クラウド請求書との連携（接続情報の保存）
--   ・pjb_mf_connection … 連携の許可で受け取ったトークン（暗号化して保存）。1行だけ
-- 安全のため、ログインした画面（ブラウザ）からは、読み書きできません（ポリシーを付けない）。サーバーだけが扱います。
-- 既存のテーブル・データは変更しません（追加のみ）。何度実行しても安全です。

CREATE TABLE IF NOT EXISTS pjb_mf_connection (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  access_token_enc TEXT NOT NULL,            -- 暗号化したアクセストークン
  refresh_token_enc TEXT,                    -- 暗号化したリフレッシュトークン
  expires_at TIMESTAMPTZ,                    -- アクセストークンの期限
  scope TEXT,
  connected_by TEXT,                         -- 連携の許可を始めた人（ログインのメール）
  connected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_sync_at TIMESTAMPTZ,
  last_sync_note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE pjb_mf_connection ENABLE ROW LEVEL SECURITY;   -- ポリシーなし＝ブラウザからは一切見えない

NOTIFY pgrst, 'reload schema';
