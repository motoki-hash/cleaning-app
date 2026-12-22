import { COST_BASIS_HINT, COST_BASIS_LABEL, type CostBasis } from '@/lib/pjb/calc'

// 原価の確かさ（仮・調整中・確定）。発注の状態から自動で判定する。色は状態の識別だけに使う
const CLS: Record<CostBasis, string> = {
  none: 'border-dashed border-slate-300 bg-white text-slate-400',
  provisional: 'border-amber-300 bg-amber-50 text-amber-800',
  adjusting: 'border-sky-300 bg-sky-50 text-sky-700',
  confirmed: 'border-emerald-300 bg-emerald-50 text-emerald-700',
}

export default function CostBasisBadge({ basis, className = '' }: { basis: CostBasis; className?: string }) {
  return (
    <span title={COST_BASIS_HINT[basis]} className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-px text-[11px] font-medium leading-4 ${CLS[basis]} ${className}`}>
      {COST_BASIS_LABEL[basis]}
    </span>
  )
}
