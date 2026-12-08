'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { fetchAll } from './fetchAll'
import type { Order } from './types'

// 全案件の発注（アラートの判定用）。案件ID → 発注の一覧
export function useAllOrders(enabled: boolean) {
  const [by, setBy] = useState<Map<string, Order[]>>(new Map())
  useEffect(() => {
    if (!enabled) return
    fetchAll<Order>(() => supabase.from('pjb_orders').select('id, project_id, status, order_amount, delivered_at, invoice_received, invoice_due_date, paid')).then(r => {
      const m = new Map<string, Order[]>()
      for (const o of r.data) m.set(o.project_id, [...(m.get(o.project_id) ?? []), o])
      setBy(m)
    })
  }, [enabled])
  return by
}
