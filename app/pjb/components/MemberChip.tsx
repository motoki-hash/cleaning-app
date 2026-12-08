'use client'

import { useEffect, useState } from 'react'
import { getStoredMember, setStoredMember } from '@/lib/pjb/member'

// いま使っている人の名前（左メニューの下）。「切り替え」で、名前の選び直し。
// 名前の選択は、メンバーが登録されているときだけ出る。未登録のときは何も出さない。
export default function MemberChip() {
  const [name, setName] = useState<string | null>(null)
  useEffect(() => { setName(getStoredMember()?.name ?? null) }, [])
  if (!name) return null
  return (
    <div className="px-3 py-2.5 border-t border-white/10 flex items-center justify-between gap-2 text-[13px]">
      <span className="text-emerald-50/90 truncate" title="操作の履歴に残る名前">{name}</span>
      <button onClick={() => { setStoredMember(null); location.reload() }} className="text-[12px] text-emerald-100/60 hover:text-white whitespace-nowrap">切り替え</button>
    </div>
  )
}
