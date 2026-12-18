-- パッチ053：FFE・OSE発注リストに「先行納品」の印を追加
--   ・pjb_ffe_items に advance_delivery（先行納品＝本納品より先に届く品目）。初期値は false
--   ・すでに備考に「先行納品」と書かれている品目だけ、印を付ける（備考の文字は変えません）
--   追加のみ。何度実行しても安全です。
ALTER TABLE pjb_ffe_items ADD COLUMN IF NOT EXISTS advance_delivery BOOLEAN NOT NULL DEFAULT false;
UPDATE pjb_ffe_items SET advance_delivery = true WHERE advance_delivery = false AND note LIKE '%先行納品%';
NOTIFY pgrst, 'reload schema';

-- 元に戻す：ALTER TABLE pjb_ffe_items DROP COLUMN advance_delivery;
