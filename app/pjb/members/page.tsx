'use client'

import { useState } from 'react'
import TopShell from '../components/TopShell'
import { useMembers, getStoredMember, setStoredMember, type Member } from '@/lib/pjb/member'
import { supabase } from '@/lib/supabase'
import PinSection from './PinSection'

// メンバー：アプリを使う人の名前。PINで入ったあと、自分の名前を一覧から選ぶ。
// 名前は自己申告で、操作の履歴・更新者に残る。権限の制限（役割ごとの操作可否）は、まだかけていない。
export default function MembersPage() {
  const { ready, members, loading, reload } = useMembers()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const add = async () => {
    const n = name.trim()
    if (!n) return
    if (members.some(m => m.name === n)) { setMsg('同じ名前がすでに登録されています'); return }
    setBusy(true); setMsg('')
    const { error } = await supabase.from('pjb_members').insert({ name: n, email: email.trim() || null, sort_order: members.length + 1 })
    setBusy(false)
    if (error) { setMsg(`登録できませんでした：${error.message}`); return }
    setName(''); setEmail(''); reload()
  }
  const patch = async (m: Member, p: Partial<Member>) => {
    setMsg('')
    const { error } = await supabase.from('pjb_members').update({ ...p, updated_at: new Date().toISOString() }).eq('id', m.id)
    if (error) { setMsg(`保存できませんでした：${error.message}`); return }
    // 自分の名前を変えたときは、端末に覚えている名前も合わせる
    if (getStoredMember()?.id === m.id && p.name) setStoredMember({ ...m, ...p } as Member)
    reload()
  }

  const active = members.filter(m => m.active), inactive = members.filter(m => !m.active)

  return (
    <TopShell active="members">
      <div className="px-4 py-5 lg:px-8 max-w-3xl">
        <h1 className="text-[20px] font-bold text-slate-900">メンバー</h1>
        <p className="text-[13.5px] text-slate-500 mt-1">PINで入ったあと、ここに登録した名前の一覧から、自分の名前を選びます。選んだ名前が、操作の履歴や更新者に残ります。</p>
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12.5px] text-amber-900 leading-relaxed">
          名前の選択は自己申告です。本人確認や、操作の制限（役割ごとの可否）はまだしていません。いまは全員が、すべての操作をできます。
        </div>

        {loading ? <p className="mt-6 text-[14px] text-slate-400">読み込み中…</p> : !ready ? (
          <div className="mt-6 rounded-lg border border-slate-200 bg-white px-4 py-4 text-[13.5px] text-slate-600">
            メンバーの登録は、まだ使えません。SQLパッチ044（<code className="text-[12.5px]">supabase-pj-budget-patch-044.sql</code>）を、Supabase の SQL Editor で実行してください。
          </div>
        ) : (
          <>
            <div className="mt-6 rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-[14px] font-semibold text-slate-900 mb-2">メンバーを追加</div>
              <div className="flex flex-wrap gap-2">
                <input value={name} onChange={e => setName(e.target.value)} placeholder="名前（履歴に残る表示名）" className="flex-1 min-w-[10rem] px-3 py-2 rounded-lg border border-slate-300 text-[14px]" />
                <input value={email} onChange={e => setEmail(e.target.value)} placeholder="メール（任意・連絡用）" className="flex-1 min-w-[10rem] px-3 py-2 rounded-lg border border-slate-300 text-[14px]" />
                <button onClick={add} disabled={busy || !name.trim()} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-[14px] font-medium disabled:opacity-40">追加</button>
              </div>
              {msg && <p className="mt-2 text-[12.5px] text-rose-600">{msg}</p>}
            </div>

            <div className="mt-5">
              <div className="text-[14px] font-semibold text-slate-900 mb-2">登録中（{active.length}人）</div>
              {active.length === 0 ? <p className="text-[13px] text-slate-400">まだ登録がありません。登録するまでは、PINのあと名前を選ばずに入れます。</p> : (
                <div className="grid gap-1.5">
                  {active.map(m => (
                    <div key={m.id} className="rounded-lg border border-slate-200 bg-white px-3 py-2 flex items-center gap-3">
                      <input defaultValue={m.name} onBlur={e => { const v = e.target.value.trim(); if (v && v !== m.name) patch(m, { name: v }) }} className="flex-1 min-w-0 text-[14px] font-medium text-slate-900 bg-transparent border-0 focus:ring-1 focus:ring-blue-300 rounded px-1" />
                      <input defaultValue={m.email ?? ''} placeholder="メール" onBlur={e => { const v = e.target.value.trim(); if (v !== (m.email ?? '')) patch(m, { email: v || null }) }} className="hidden sm:block w-48 text-[12.5px] text-slate-500 bg-transparent border-0 focus:ring-1 focus:ring-blue-300 rounded px-1" />
                      <span className="text-[11.5px] text-slate-400 whitespace-nowrap" title="役割ごとの制限は、まだかけていません">全部可</span>
                      <button onClick={() => { if (confirm(`「${m.name}」を無効にします。名前の一覧に出なくなります（履歴の名前は残ります）。`)) patch(m, { active: false }) }} className="text-[12.5px] text-slate-400 hover:text-rose-600 whitespace-nowrap">無効にする</button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {inactive.length > 0 && (
              <div className="mt-5">
                <div className="text-[14px] font-semibold text-slate-500 mb-2">無効（{inactive.length}人）</div>
                <div className="grid gap-1.5">
                  {inactive.map(m => (
                    <div key={m.id} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 flex items-center gap-3">
                      <span className="flex-1 text-[14px] text-slate-500">{m.name}</span>
                      <button onClick={() => patch(m, { active: true })} className="text-[12.5px] text-blue-600 hover:underline whitespace-nowrap">有効に戻す</button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        <PinSection />
      </div>
    </TopShell>
  )
}
