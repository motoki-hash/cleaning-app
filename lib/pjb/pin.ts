// PINログインの補助。PINの照合そのものはサーバー（/api/pjb/login）で行う。
// ここでは「最後に操作した時刻」だけを端末（ブラウザ）に覚えておく。
// 使っている端末では、期間が過ぎてもPINに戻さない（ログアウトしたときだけ、PINから入り直す）。

export const PIN_LENGTH = 6
export const AUTO_LOCK_MS = Infinity   // 期間による自動ロックはしない

const KEY_ACTIVE = 'pjb_active_at'

// 最後の操作から AUTO_LOCK_MS 以内なら「ログイン中」とみなす（タブをまたいで共有）
export const isUnlocked = () => {
  try {
    const ts = Number(localStorage.getItem(KEY_ACTIVE))
    return !!ts && Date.now() - ts < AUTO_LOCK_MS
  } catch { return false }
}
export const markUnlocked = () => { try { localStorage.setItem(KEY_ACTIVE, String(Date.now())) } catch { /* 保存できなくても動作は続ける */ } }
export const lockNow = () => { try { localStorage.removeItem(KEY_ACTIVE) } catch { /* 無視 */ } }
