-- パッチ045：PINをアプリ上で変えられるようにする
--   ・pjb_pin_config … PINのハッシュ（PINそのものは保存しない）。1行だけ。
-- ポリシーを作らず、権限も外すので、ブラウザ（anon / authenticated）からは一切読み書きできない。
-- サーバー（service_role）だけが操作できる。
-- この表に行がないあいだは、これまでどおり、環境変数 PJB_LOGIN_PIN のPINで入る。
-- ※ アプリでPINを変えたあとに環境変数へ戻したいときは、この表の行を消す（delete from pjb_pin_config;）。
-- 既存のテーブル・データは変更しません（追加のみ）。何度実行しても安全です。

CREATE TABLE IF NOT EXISTS pjb_pin_config (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  pin_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT
);

ALTER TABLE pjb_pin_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON pjb_pin_config FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';
