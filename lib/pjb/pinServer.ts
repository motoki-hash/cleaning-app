import crypto from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

// PINの照合・保存（サーバー専用）。ブラウザからは読み込まない。
// 保存するのはハッシュ（scrypt）だけで、PINそのものは持たない。
// アプリで設定したPIN（pjb_pin_config）があればそれを使い、なければ環境変数 PJB_LOGIN_PIN を使う。

const safeEqualStr = (a: string, b: string) => {
  const ha = crypto.createHash('sha256').update(a).digest()
  const hb = crypto.createHash('sha256').update(b).digest()
  return crypto.timingSafeEqual(ha, hb)
}
const scryptHex = (pin: string, saltHex: string) => crypto.scryptSync(pin, Buffer.from(saltHex, 'hex'), 32).toString('hex')

export function hashPin(pin: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString('hex')
  return { hash: scryptHex(pin, salt), salt }
}

export type PinConfig =
  | { source: 'db'; hash: string; salt: string; updatedAt: string | null; updatedBy: string | null }
  | { source: 'env' }
  | { source: 'error'; message: string }

// 表がまだ無い（SQLパッチ045が未実行）ときは、環境変数のPINを使う。それ以外の読み込みエラーは、安全のため止める。
export async function loadPinConfig(admin: SupabaseClient): Promise<PinConfig> {
  const { data, error } = await admin.from('pjb_pin_config').select('pin_hash, salt, updated_at, updated_by').eq('id', 1).maybeSingle()
  if (error) {
    const missing = error.code === '42P01' || error.code === 'PGRST205' || /does not exist|schema cache/i.test(error.message)
    return missing ? { source: 'env' } : { source: 'error', message: error.message }
  }
  if (!data) return { source: 'env' }
  return { source: 'db', hash: data.pin_hash, salt: data.salt, updatedAt: data.updated_at, updatedBy: data.updated_by }
}

export function checkPin(input: string, cfg: PinConfig, envPin: string | undefined): boolean {
  if (cfg.source === 'db') return safeEqualStr(scryptHex(input, cfg.salt), cfg.hash)
  if (cfg.source === 'env') return !!envPin && safeEqualStr(input, envPin)
  return false
}

// 推測されやすいPINを弾く（同じ数字の繰り返し・連番・2〜3桁の繰り返し）
export function weakPinReason(pin: string): string | null {
  if (/^(\d)\1{5}$/.test(pin)) return '同じ数字が続くPINは使えません'
  if ('0123456789'.includes(pin) || '9876543210'.includes(pin)) return '連番のPINは使えません'
  if (/^(\d\d)\1\1$/.test(pin) || /^(\d\d\d)\1$/.test(pin)) return '同じ並びの繰り返しのPINは使えません'
  return null
}
