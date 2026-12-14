'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { fetchAll } from './fetchAll'

// 案件ごとの売上請求の登録数。読み込み前、または表が無いときは null（入力漏れの判定に使わない）
export function useInvoiceCounts(): Map<string, number> | null {
  const [m, setM] = useState<Map<string, number> | null>(null)
  useEffect(() => {
    let alive = true
    fetchAll(() => supabase.from('pjb_sales_invoices').select('project_id')).then(r => {
      if (!alive || r.error) return
      const c = new Map<string, number>()
      for (const x of (r.data || []) as Array<{ project_id: string }>) c.set(x.project_id, (c.get(x.project_id) ?? 0) + 1)
      setM(c)
    })
    return () => { alive = false }
  }, [])
  return m
}
