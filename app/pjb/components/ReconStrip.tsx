import { formatYen, formatSignedYen } from '@/lib/pjb/format'
import { reconState, RECON_LABEL, RECON_CLS } from '@/lib/pjb/reconcile'

// 売上と請求書の突合だけを、1行で見せる帯（すべて税抜。入金済みだけ税込）
export default function ReconStrip({ sales, invoicedExcl, receivedIncl }: { sales: number; invoicedExcl: number; receivedIncl: number }) {
  const st = reconState(sales, invoicedExcl)
  const unbilled = Math.round(sales - invoicedExcl)
  const cell = 'px-4 py-3 min-w-[9rem]'
  return (
    <div className="rounded-xl border border-slate-200 bg-white mb-4 overflow-hidden">
      <div className="px-4 pt-2.5 text-[12px] text-slate-500">売上と請求書の突合（税抜）</div>
      <div className="flex flex-wrap items-stretch divide-x divide-slate-100">
        <div className={cell}><div className="text-[12px] text-slate-500">BNS売上</div><div className="text-[20px] font-semibold text-slate-900 tabular-nums">{formatYen(sales)}</div></div>
        <div className={cell}><div className="text-[12px] text-slate-500">請求済み</div><div className="text-[20px] font-semibold text-slate-900 tabular-nums">{formatYen(invoicedExcl)}</div></div>
        <div className={cell}><div className="text-[12px] text-slate-500">未請求（売上 − 請求済み）</div><div className={`text-[20px] font-semibold tabular-nums ${st === 'over' ? 'text-rose-600' : unbilled > 10 ? 'text-amber-700' : 'text-slate-900'}`}>{formatSignedYen(unbilled)}</div></div>
        <div className={cell}><div className="text-[12px] text-slate-500">入金済み（税込）</div><div className="text-[20px] font-semibold text-slate-900 tabular-nums">{formatYen(receivedIncl)}</div></div>
        <div className={`${cell} flex items-center`}><span className={`text-[13px] px-3 py-1 rounded-full border font-medium ${RECON_CLS[st]}`}>{RECON_LABEL[st]}</span></div>
      </div>
    </div>
  )
}
