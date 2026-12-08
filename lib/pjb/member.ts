'use client'

import { useCallback, useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'

// 個人の名前（PINで入ったあとに、一覧から選ぶ）。
// 名前は「自己申告」で、本人確認ではない。操作履歴・更新者に残すためのもの（権限の強制には使えない）。
export type Member = { id: string; name: string; email: string | null; role: string; active: boolean; sort_order: number }

const KEY = 'pjb_member'   // { id, name }
type Stored = { id: string; name: string }

export const getStoredMember = (): Stored | null => {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const v = JSON.parse(raw)
    return v && typeof v.id === 'string' && typeof v.name === 'string' ? v : null
  } catch { return null }
}
export const currentMemberName = (): string | null => getStoredMember()?.name ?? null

export const setStoredMember = (m: Member | null) => {
  try {
    if (!m) { localStorage.removeItem(KEY); return }
    localStorage.setItem(KEY, JSON.stringify({ id: m.id, name: m.name }))
    // 会議の記録・リスクの更新者の欄が、最初から自分の名前になるようにする
    localStorage.setItem('pjb-meeting-author', m.name)
  } catch { /* 保存できなくても動作は続ける */ }
}

// 有効なメンバーの一覧。テーブルがまだ無い（SQLパッチ044が未実行）ときは ready=false
export async function loadMembers(): Promise<{ ready: boolean; members: Member[] }> {
  const { data, error } = await supabase.from('pjb_members').select('*').order('sort_order').order('created_at')
  if (error) return { ready: false, members: [] }
  return { ready: true, members: (data || []) as Member[] }
}

export function useMembers() {
  const [state, setState] = useState<{ ready: boolean; members: Member[]; loading: boolean }>({ ready: false, members: [], loading: true })
  const reload = useCallback(async () => {
    const r = await loadMembers()
    setState({ ...r, loading: false })
  }, [])
  useEffect(() => { reload() }, [reload])
  return { ...state, reload }
}
