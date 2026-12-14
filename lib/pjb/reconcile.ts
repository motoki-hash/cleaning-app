// 売上と請求書の突合（税抜どうし）。BNS売上と、請求済みの合計を比べて、状態を決める。
// 税の端数（行ごとの四捨五入）で数円ずれることがあるため、±10円までは「一致」とみなす。
export type ReconState = 'nosales' | 'none' | 'partial' | 'done' | 'over'

export const RECON_TOLERANCE = 10

export const RECON_LABEL: Record<ReconState, string> = {
  nosales: '売上なし', none: '請求なし', partial: '請求の途中', done: '請求完了', over: '請求しすぎ',
}
export const RECON_CLS: Record<ReconState, string> = {
  nosales: 'bg-slate-50 text-slate-500 border-slate-200',
  none: 'bg-amber-50 text-amber-800 border-amber-200',
  partial: 'bg-sky-50 text-sky-800 border-sky-200',
  done: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  over: 'bg-rose-50 text-rose-700 border-rose-200',
}
// 一覧で上に出す順（確認が必要なものから）
export const RECON_ORDER: Record<ReconState, number> = { over: 0, none: 1, partial: 2, done: 3, nosales: 4 }

export function reconState(sales: number, invoiced: number): ReconState {
  const s = Math.round(sales), i = Math.round(invoiced)
  if (s <= 0 && i <= 0) return 'nosales'
  if (i <= 0) return 'none'
  if (Math.abs(s - i) <= RECON_TOLERANCE) return 'done'
  return i > s ? 'over' : 'partial'
}
