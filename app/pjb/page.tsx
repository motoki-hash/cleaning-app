'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { supabase } from '@/lib/supabase'
import { authState } from '@/lib/pjb/authState'
import { syncAssignmentsFromNames } from '@/lib/pjb/staff'
import { DEFAULT_CATEGORIES, BUSINESSES, UNCLASSIFIED, STAFF_FIELDS } from '@/lib/pjb/constants'
import { fiscalYearOf, currentFiscal, monthInputToDate } from '@/lib/pjb/fiscal'
import { useProjectCards, type ProjectCardData } from '@/lib/pjb/useProjectCards'
import { formatYen, formatSignedYen, formatPercent } from '@/lib/pjb/format'
import { budgetGapStatus, hasBudgetKpi } from '@/lib/pjb/calc'
import { periodLabelOf } from '@/lib/pjb/periods'
import { useMeetingData } from '@/lib/pjb/meeting'
import { useImageUrls, uploadProjectImage, imagePosCss } from '@/lib/pjb/projectImage'
import { logActivity } from '@/lib/pjb/activity'
import { useInvoiceCounts } from '@/lib/pjb/useInvoiceCounts'
import { completenessRowsOf, type Missing } from '@/lib/pjb/completeness'
import { MoneyInput } from './components/ui'
import TopShell from './components/TopShell'
import BcsMark from './components/BcsMark'
import DeleteProjectModal from './components/DeleteProjectModal'
import ImagePosModal from './components/ImagePosModal'
import { makeIsOver } from '@/lib/pjb/dashboard'
import type { Project } from '@/lib/pjb/types'



// 案件ごとの「入力が足りない項目」（入力状況と同じ判定）。カードに「未入力 n」を出すために、配って使う
const GapsCtx = createContext<Map<string, Missing[]>>(new Map())
const GapChip = ({ id }: { id: string }) => {
  const g = useContext(GapsCtx).get(id)
  if (!g || g.length === 0) return null
  return <span title={`入力が足りない項目：${g.map(x => x.label).join('、')}`} className="text-[11.5px] px-1.5 py-0.5 rounded-full border border-amber-300 bg-amber-50 text-amber-800 font-medium whitespace-nowrap">未入力 {g.length}</span>
}

// 案件の画像（保存場所 → 表示用URL）を、一覧でまとめて作って、カードに配る
const ImgCtx = createContext<Map<string, string>>(new Map())
const ReloadCtx = createContext<() => void>(() => {})
// 貼り付けを受け取るカードは、いつも1枚だけ（カーソルが最後に乗ったカード）。スクロールなどで、前のカードの「離れた」が届かなくても、2枚に同時に貼られないようにする
let pasteTargetId: string | null = null
// カードの画像。画像がなくても、ここから入れられる（「画像を選ぶ」、または、カードの上にカーソルを置いて貼り付け Cmd+V／Ctrl+V、ファイルのドラッグ）
function CardImage({ projectId, path, pos }: { projectId: string; path?: string | null; pos?: string | null }) {
  const url = useContext(ImgCtx).get(path ?? '')
  const reload = useContext(ReloadCtx)
  const [busy, setBusy] = useState(false)
  const [hover, setHover] = useState(false)
  const [over, setOver] = useState(false)
  const [adjust, setAdjust] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const put = useCallback(async (f: File | undefined | null) => {
    if (!f) return
    setBusy(true)
    const r = await uploadProjectImage(projectId, f)
    if (r.error || !r.path) { setBusy(false); alert(r.error ?? '保存できませんでした'); return }
    const { error } = await supabase.from('pjb_projects').update(pos === undefined ? { image_path: r.path } : { image_path: r.path, image_pos: null }).eq('id', projectId)
    setBusy(false)
    if (error) { alert(`画像を保存できませんでした：${error.message}`); return }
    await logActivity({ projectId, action: 'update', entityType: 'project', entityLabel: '案件の画像', before: path ?? '', after: r.path })
    reload()
  }, [projectId, path, pos, reload])
  const savePos = async (v: string) => {
    const { error } = await supabase.from('pjb_projects').update({ image_pos: v }).eq('id', projectId)
    if (error) { alert(`位置を保存できませんでした：${error.message}`); return }
    await logActivity({ projectId, action: 'update', entityType: 'project', entityLabel: '案件の画像の位置', before: pos ?? '', after: v })
    setAdjust(false)
    reload()
  }
  // カードの上にカーソルがあるとき、コピーした画像を貼り付けられる（文字を入力している最中は、何もしない）
  const putRef = useRef(put)
  putRef.current = put
  useEffect(() => {
    if (!hover) return
    const onPaste = (e: ClipboardEvent) => {
      if (pasteTargetId !== projectId) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      const f = Array.from(e.clipboardData?.files ?? []).find(x => x.type.startsWith('image/'))
      if (!f) return
      e.preventDefault()
      putRef.current(f)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [hover, projectId])
  const stop = (e: React.SyntheticEvent) => { e.stopPropagation() }
  return (
    <div className="-mx-4 -mt-4 mb-3 pt-[3px]"
      onMouseEnter={() => { pasteTargetId = projectId; setHover(true) }} onMouseMove={() => { if (pasteTargetId !== projectId) pasteTargetId = projectId }}
      onMouseLeave={() => { if (pasteTargetId === projectId) pasteTargetId = null; setHover(false) }}
      onDragOver={e => { if (Array.from(e.dataTransfer.types).includes('Files')) { e.preventDefault(); setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={e => { const f = Array.from(e.dataTransfer.files).find(x => x.type.startsWith('image/')); if (f) { e.preventDefault(); setOver(false); put(f) } }}>
      <div className={`relative aspect-[16/10] overflow-hidden rounded-t-[7px] flex items-center justify-center ${over ? 'bg-blue-50 ring-2 ring-blue-400 ring-inset' : 'bg-slate-100'}`}>
        {path
          // eslint-disable-next-line @next/next/no-img-element
          ? (url && <img src={url} alt="" loading="lazy" draggable={false} className="w-full h-full object-cover" style={{ objectPosition: imagePosCss(pos) }} />)
          : <svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="#CBD5E1" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M4 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M14 9h5a1 1 0 0 1 1 1v11M3 21h18M8 8h2M8 12h2M8 16h2M17 13h1M17 17h1" /></svg>}
        <div className={`absolute bottom-2 right-2 flex gap-1.5 ${path && !busy ? 'opacity-0 group-hover:opacity-100 focus-within:opacity-100' : ''} transition-opacity`}>
          {path && url && !busy && (
            <button type="button"
              onClick={e => { e.preventDefault(); e.stopPropagation(); if (pos === undefined) { alert('画像の位置を保存する準備が、まだできていません。\nsupabase-pj-budget-patch-052.sql を、Supabase（PJ予算管理）で実行してください。'); return } setAdjust(true) }}
              className="text-[12px] px-2.5 py-1 rounded-md bg-white/95 border border-slate-200 text-slate-700 shadow-sm hover:bg-white">位置を調整</button>
          )}
          <button type="button" disabled={busy}
            onClick={e => { e.preventDefault(); e.stopPropagation(); inputRef.current?.click() }}
            className="text-[12px] px-2.5 py-1 rounded-md bg-white/95 border border-slate-200 text-slate-700 shadow-sm hover:bg-white">
            {busy ? '保存中…' : path ? '画像を変える' : '画像を選ぶ'}
          </button>
        </div>
        {!path && !busy && <span className="absolute bottom-2 left-3 text-[11.5px] text-slate-400">コピーして貼り付け（Cmd+V）もできます</span>}
        <input ref={inputRef} type="file" accept="image/*" className="hidden" onClick={stop}
          onChange={e => { put(e.target.files?.[0]); e.target.value = '' }} />
      </div>
      {adjust && url && <ImagePosModal url={url} initial={pos} onSave={savePos} onClose={() => setAdjust(false)} />}
    </div>
  )
}
// カードの見出し：ホテル名が基本。ホテル名がなければ物件名、どちらもなければ案件名（最初に作るときに入れた名前は、物件名として扱う）
type Namey = { name: string; hotel_name?: string | null; property_name?: string | null; address?: string | null }
const cardTitles = (ps: Namey[]) => {
  const pick = (f: (p: Namey) => string | null | undefined) => ps.map(f).find(x => !!x && x.trim() !== '')?.trim() ?? ''
  const hotel = pick(p => p.hotel_name), prop = pick(p => p.property_name), name = ps[0].name
  const title = hotel || prop || name
  const sub = hotel ? (prop || name) : ''
  return { title, sub: sub && sub !== title ? sub : '', address: pick(p => p.address) }
}
// ホテル名・物件名（入っているものだけ）
function PlaceNames({ sub, address }: { sub?: string; address?: string }) {
  if (!sub && !address) return null
  return (
    <div className="mt-1 leading-snug">
      {sub && <div className="text-[13px] text-slate-600 break-words">{sub}</div>}
      {address && (
        <div className="flex items-start gap-1.5 text-[12px] text-slate-500">
          <span className="break-words select-text cursor-text min-w-0" onClick={e => { e.preventDefault(); e.stopPropagation() }}>{address}</span>
          {/* カードはリンクの中なので、リンクを入れ子にせず、ボタンで地図を新しいタブで開く */}
          <button type="button" title="Googleマップで開く" aria-label="Googleマップで開く"
            onClick={e => { e.preventDefault(); e.stopPropagation(); window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address.replace(/^〒?\s*\d{3}-?\d{4}\s*/, ''))}`, '_blank', 'noopener,noreferrer') }}
            className="shrink-0 mt-px text-slate-400 hover:text-blue-600">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.3" /></svg>
          </button>
        </div>
      )}
    </div>
  )
}

// 予算に対しての進捗（消化率）。細かい金額は、案件のページで見る
function Progress({ budget, spent, over }: { budget: number; spent: number; over: boolean }) {
  if (!(budget > 0)) return <div className="text-[12.5px] text-amber-700">予算の進捗：PJ総予算が未入力です</div>
  const rate = spent / budget
  return (
    <div>
      <div className="flex items-baseline justify-between text-[12.5px] mb-1">
        <span className="text-slate-500">予算の進捗</span>
        <span className={`font-semibold tabular-nums ${over ? 'text-rose-600' : 'text-slate-800'}`}>{Math.round(rate * 100)}%</span>
      </div>
      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
        <div className={`h-full ${over ? 'bg-rose-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, Math.max(0, rate * 100))}%` }} />
      </div>
    </div>
  )
}

type SortKey = 'newest' | 'business' | 'name' | 'budget' | 'sell' | 'profit' | 'margin'
const SORT_LABELS: Record<SortKey, string> = {
  newest: '登録が新しい順', business: '事業別（illi → Kyo → Setup）', name: '案件名順', budget: '総予算が大きい順', sell: '売上が大きい順', profit: '利益が大きい順', margin: '利益率が高い順',
}

type Filter = '全て' | '未着手' | '進行中' | '完了' | '予算超過' | '要対応あり' | '今期売上'

// 担当者の絞り込みの候補に出さない名前（案件への割り当てはそのまま。リソース管理にも影響しない）
const PERSON_FILTER_HIDDEN = ['moss', '山本 健二', '未定']

export default function PjbHomePage() {
  const router = useRouter()
  const [checked, setChecked] = useState(authState.checked)
  const { cards, loading, reload: load } = useProjectCards(checked)
  const meeting = useMeetingData()
  const invoiceCount = useInvoiceCounts()
  const imageUrls = useImageUrls(cards.map(c => c.project.image_path))
  const gaps = useMemo(() => new Map(completenessRowsOf({ projects: meeting.projects, cards, risks: meeting.risks, autoBy: meeting.autoBy, schedBy: meeting.schedBy, updates: meeting.updates, invoiceCount }).map(r => [r.p.id, r.c.missing] as const)), [meeting.projects, cards, meeting.risks, meeting.autoBy, meeting.schedBy, meeting.updates, invoiceCount])
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('全て')
  const [showNew, setShowNew] = useState(false)
  const [businessFilter, setBusinessFilter] = useState<string>('すべて')
  const [sortKey, setSortKey] = useState<SortKey>('newest')
  const [tidy, setTidy] = useState(false)   // 整理モード：一覧のカードに「削除」を出す
  const [delTarget, setDelTarget] = useState<{ id: string; name: string } | null>(null)
  const [person, setPerson] = useState('')   // 担当者で絞り込む（進行管理・品質管理・デザインのどれかに入っている案件）
  // ダッシュボードのタイル・事業別の行から開いたときは、その条件で絞り込む（?filter=進行中 / ?biz=事業名）
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const f = q.get('filter') as Filter | null
    if (f && ['未着手', '進行中', '完了', '予算超過', '要対応あり', '今期売上'].includes(f)) setFilter(f)
    const bz = q.get('biz')
    if (bz) setBusinessFilter(bz)
    try { const v = window.localStorage.getItem('pjb-list-person') || ''; setPerson(PERSON_FILTER_HIDDEN.includes(v) ? '' : v) } catch { /* 保存できなくても使える */ }
  }, [])

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) { router.push('/login?redirect=%2Fpjb'); return }
      authState.checked = true
      setChecked(true)
    })
  }, [router])

  const isOver = useMemo(() => makeIsOver(cards), [cards])

  const filtered = useMemo(() => {
    const list = cards.filter(c => {
      if (businessFilter !== 'すべて' && c.business !== businessFilter) return false
      if (person && !c.pmNames.includes(person) && !c.qaNames.includes(person) && !c.designNames.includes(person)) return false
      if (query && ![c.project.name, c.project.hotel_name, c.project.property_name, c.project.address].some(x => (x ?? '').toLowerCase().includes(query.toLowerCase()))) return false
      if (filter === '未着手') return c.project.status === '未着手'
      if (filter === '進行中') return c.project.status === '進行中'
      if (filter === '完了') return c.project.status === '完了'
      if (filter === '予算超過') return isOver(c)
      if (filter === '要対応あり') return c.alertCount > 0
      if (filter === '今期売上') return c.project.status !== '未着手' && fiscalYearOf(c.project.sales_month) === currentFiscal().year
      return true
    })
    const margin = (c: ProjectCardData) => (c.bnsSell > 0 && c.costBasis !== 'none' ? c.grossProfit / c.bnsSell : -Infinity)   // 原価未入力は、利益率が高い順の最後に回す
    const cmp: Record<SortKey, (a: ProjectCardData, b: ProjectCardData) => number> = {
      newest: (a, b) => b.project.created_at.localeCompare(a.project.created_at),
      // 事業の並び（illi → Kyo → Setup → 未分類）。同じ事業の中は、登録が新しい順
      business: (a, b) => businessOrder(a.business) - businessOrder(b.business) || b.project.created_at.localeCompare(a.project.created_at),
      name: (a, b) => a.project.name.localeCompare(b.project.name, 'ja'),
      budget: (a, b) => b.totalBudget - a.totalBudget,
      sell: (a, b) => b.bnsSell - a.bnsSell,
      profit: (a, b) => b.grossProfit - a.grossProfit,
      margin: (a, b) => margin(b) - margin(a),
    }
    return list.sort(cmp[sortKey])
  }, [cards, isOver, query, filter, businessFilter, sortKey, person])

  // 期のある案件（group_idが同じ）は、1枚のカードにまとめる。絞り込みに合う期が1つでもあれば表示し、合計は全期で出す
  const units = (() => {
    const seen = new Set<string>()
    const out: Array<{ key: string; members: ProjectCardData[] }> = []
    for (const c of filtered) {
      const gid = c.project.group_id
      if (!gid) { out.push({ key: c.project.id, members: [c] }); continue }
      if (seen.has(gid)) continue
      seen.add(gid)
      out.push({ key: gid, members: cards.filter(x => x.project.group_id === gid).sort((a, b) => (a.project.period_no ?? 99) - (b.project.period_no ?? 99)) })
    }
    return out
  })()
  const renderUnit = (u: { key: string; members: ProjectCardData[] }) =>
    u.members.length > 1 || u.members[0].project.group_id ? <GroupCard key={u.key} members={u.members} onDelete={tidy ? setDelTarget : undefined} /> : <ProjectCard key={u.key} data={u.members[0]} onDelete={tidy ? setDelTarget : undefined} />

  // 事業の並び（登録している事業 → 未分類）。案件がある事業だけ、絞り込みの候補に出す
  const businessNames = [...BUSINESSES, UNCLASSIFIED]
  // 担当者の候補：進行管理・品質管理・デザインのどれかに入っている人。いまの事業の絞り込みに関係なく、全案件から集める
  const people = useMemo(() => {
    const count = new Map<string, number>()
    for (const c of cards) for (const n of new Set([...c.pmNames, ...c.qaNames, ...c.designNames])) { if (!PERSON_FILTER_HIDDEN.includes(n)) count.set(n, (count.get(n) ?? 0) + 1) }
    return Array.from(count.entries()).sort((a, b) => a[0].localeCompare(b[0], 'ja'))
  }, [cards])
  const choosePerson = (n: string) => {
    setPerson(n)
    try { window.localStorage.setItem('pjb-list-person', n) } catch { /* 保存できなくても使える */ }
  }

  if (!checked) return null

  return (
    <GapsCtx.Provider value={gaps}>
    <ImgCtx.Provider value={imageUrls}>
    <ReloadCtx.Provider value={load}>
    <TopShell active="home">
    <div className="min-h-screen bg-slate-100 pb-24">
      {/* 上部：タイトル＋状況のタイル（明るい背景） */}
      <div>
        <header className="bg-white border-b border-slate-200">
          <div className="max-w-[1240px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <BcsMark size={30} />
              <h1 className="text-[18px] font-semibold text-slate-900 whitespace-nowrap">Budget Control System</h1>
              <span className="hidden sm:inline text-[12px] font-mono tracking-wide text-slate-400">BARE NOTE STUDIO</span>
            </div>
            <button
              onClick={() => setShowNew(true)}
              className="text-[14px] font-medium bg-[#17382f] hover:bg-[#0f2a22] text-white px-4 py-2 rounded-lg whitespace-nowrap"
            >
              ＋ 新規案件
            </button>
          </div>
        </header>
      </div>

      <main className="max-w-[1240px] mx-auto px-4 sm:px-6 lg:px-8 pt-6">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 mb-3">
          <h2 className="text-[16px] font-semibold text-slate-900 sm:mr-3">
            案件一覧 <span className="text-[13px] font-normal text-slate-400">{units.length}件</span>
          </h2>
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="案件名・ホテル名・物件名で検索"
            className="w-full sm:w-64 border border-slate-200 bg-white rounded-lg px-3 py-2 text-[14px]"
          />
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
            {(['全て', '未着手', '進行中', '完了', '予算超過', '要対応あり', '今期売上'] as Filter[]).map(f => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                className={`text-[13px] px-3 py-1.5 rounded-full whitespace-nowrap border ${
                  filter === f ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-4">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[12.5px] text-slate-500 mr-1">事業</span>
            {['すべて', ...businessNames.filter(n => n !== UNCLASSIFIED || cards.some(c => c.business === UNCLASSIFIED))].map(n => (
              <button key={n} onClick={() => setBusinessFilter(n)}
                className={`text-[13px] px-3 py-1.5 rounded-full whitespace-nowrap border ${
                  businessFilter === n ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'
                }`}>
                {n !== 'すべて' && <span className="inline-block w-2 h-2 rounded-full mr-1.5 align-middle" style={{ backgroundColor: bizColor(n) }} />}{n}{n !== 'すべて' && <span className="ml-1 opacity-60">{cards.filter(c => c.business === n).length}</span>}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-[13px] text-slate-600">
            担当者
            <select value={person} onChange={e => choosePerson(e.target.value)} aria-label="担当者で絞り込む"
              className={`border rounded-lg px-2 py-1.5 text-[13px] ${person ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white'}`}>
              <option value="">全員</option>
              {people.map(([n, k]) => <option key={n} value={n}>{n}（{k}件）</option>)}
              {person && !people.some(([n]) => n === person) && <option value={person}>{person}</option>}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-[13px] text-slate-600">
            並べ替え
            <select value={sortKey} onChange={e => setSortKey(e.target.value as SortKey)} className="border border-slate-200 bg-white rounded-lg px-2 py-1.5 text-[13px]">
              {(Object.keys(SORT_LABELS) as SortKey[]).map(k => <option key={k} value={k}>{SORT_LABELS[k]}</option>)}
            </select>
          </label>
          <button
            onClick={() => setTidy(t => !t)}
            className={`text-[13px] px-3 py-1.5 rounded-lg border whitespace-nowrap sm:ml-auto ${tidy ? 'bg-rose-50 border-rose-300 text-rose-700 font-medium' : 'bg-white border-slate-200 text-slate-600'}`}
          >
            {tidy ? '整理をやめる' : '案件を整理（削除）'}
          </button>
        </div>
        {tidy && (
          <p className="text-[12.5px] text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 mb-3">
            整理モードです。各案件の「削除」を押すと、その案件の予算・発注・支払・スケジュールがすべて消えます（元に戻せません）。削除の前に、確認が2回出ます。
          </p>
        )}

        {loading && <p className="text-center text-[14px] text-slate-400 py-10">読み込み中…</p>}
        {!loading && filtered.length === 0 && (
          <div className="bg-white rounded-xl border border-dashed border-slate-300 text-center text-[14px] text-slate-400 py-16">
            {cards.length === 0 ? 'まだ案件がありません。右上の「＋ 新規案件」から作成してください。' : '該当する案件がありません'}
          </div>
        )}

        {filtered.length > 0 && (
          <div className="grid gap-6">
            {businessNames.map(name => {
              const us = units.filter(u => u.members[0].business === name)
              if (us.length === 0) return null
              const list = us.flatMap(u => u.members)
              const sell = list.reduce((s, c) => s + c.bnsSell, 0)
              const profit = list.reduce((s, c) => s + c.grossProfit, 0)
              return (
                <section key={name}>
                  <div className="flex items-baseline gap-3 mb-2">
                    <h3 className="text-[15px] font-bold text-slate-900">{name}</h3>
                    <span className="text-[12.5px] text-slate-500">{us.length}件　売上 {formatYen(sell)}　利益 {formatSignedYen(profit)}</span>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {us.map(renderUnit)}
                  </div>
                </section>
              )
            })}
          </div>
        )}
      </main>

      {delTarget && (

        <DeleteProjectModal

          projectId={delTarget.id}

          projectName={delTarget.name}

          onClose={() => setDelTarget(null)}

          onDeleted={() => { setDelTarget(null); load() }}

        />

      )}

      {showNew && <NewProjectModal onClose={() => setShowNew(false)} onCreated={(id) => router.push(`/pjb/${id}`)} />}
    </div>
    </TopShell>
    </ReloadCtx.Provider>
    </ImgCtx.Provider>
    </GapsCtx.Provider>
  )
}

const STATUS_PILL: Record<Project['status'], string> = {
  '未着手': 'bg-slate-100 text-slate-600 border-slate-300',
  '進行中': 'bg-blue-50 text-blue-700 border-blue-200',
  '完了': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  '保留': 'bg-amber-50 text-amber-700 border-amber-200',
}

function ProjectCard({ data, onDelete }: { data: ProjectCardData; onDelete?: (t: { id: string; name: string }) => void }) {
  const { project } = data
  const names = cardTitles([project])
  const over = data.remaining < 0
  const tone = over ? 'border-rose-300' : 'border-slate-200'
  const kpi = hasBudgetKpi(data.business)
  const gapStatus = kpi ? budgetGapStatus(data.totalBudget, data.budgetGap) : 'unset'

  return (
    <Link href={`/pjb/${project.id}`} draggable={false} onClick={e => { if (window.getSelection()?.toString()) e.preventDefault() }} style={{ '--pjb-accent': bizColor(data.business) } as React.CSSProperties} className={`pjb-card group block rounded-xl border bg-white p-4 ${tone}`}>
      <CardImage projectId={project.id} path={project.image_path} pos={project.image_pos} />
      <div className="mb-3">
        <div className="min-w-0">
          <div className="text-[15px] font-semibold text-slate-900 break-words">{names.title}</div>
          <PlaceNames sub={names.sub} address={names.address} />
          <span className={`inline-block mt-1 text-[12px] px-2 py-0.5 rounded-full border font-medium ${STATUS_PILL[project.status]}`}>
            {project.status}
          </span>
          <span className="inline-block mt-1 ml-1.5 text-[12px] px-2 py-0.5 rounded-full border border-slate-200 bg-white text-slate-600 whitespace-nowrap">
            {data.business}
          </span>
          {project.status !== '未着手' && fiscalYearOf(project.sales_month) === currentFiscal().year && (
            <span className="inline-block mt-1 ml-1.5 text-[12px] px-2 py-0.5 rounded-full border border-emerald-300 bg-white text-emerald-700 font-medium whitespace-nowrap">今期売上</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 mt-2">
          {onDelete && <DeleteChip onClick={() => onDelete({ id: project.id, name: project.name })} />}
          {gapStatus === 'ok' && <Badge tone="good">予実1%以内</Badge>}
          {(gapStatus === 'over' || gapStatus === 'under') && <Badge tone={gapStatus === 'over' ? 'danger' : 'warning'}>予実1%超</Badge>}
          {over && <Badge tone="danger">超過</Badge>}
          <GapChip id={project.id} />
                    {data.alertCount > 0 && <Badge tone="info">要対応 {data.alertCount}件</Badge>}
        </div>
      </div>

      <Assignees pm={data.pmNames} qa={data.qaNames} design={data.designNames} />
      <Progress budget={data.totalBudget} spent={data.executionBudget} over={over} />
    </Link>
  )
}

// 期のある案件のカード：全期の合計と、期ごとの行（期を押すと、その期の案件ページへ）
// 進行管理・品質管理の担当者（複数名OK）。ない役割は出さない
function Assignees({ pm, qa, design }: { pm: string[]; qa: string[]; design: string[] }) {
  if (pm.length === 0 && qa.length === 0 && design.length === 0) return null
  return (
    <div className="text-[12px] text-slate-500 mb-2">
      {pm.length > 0 && <span className="mr-3">進行 {pm.join('・')}</span>}
      {qa.length > 0 && <span className="mr-3">品質 {qa.join('・')}</span>}
      {design.length > 0 && <span>デザイン {design.join('・')}</span>}
    </div>
  )
}

// 事業ごとの色（カードの上端のラインと、事業の絞り込みボタンの点）
const BIZ_COLOR: Record<string, string> = { 'illi Stays & Hotels': '#008CE3', 'Kyo Residence': '#796EFF', 'Setup Office': '#059669' }
const bizColor = (name: string) => BIZ_COLOR[name] ?? '#94A3B8'

const businessOrder = (name: string) => { const i = (BUSINESSES as readonly string[]).indexOf(name); return i < 0 ? BUSINESSES.length : i }

const uniqueNames = (names: string[]) => Array.from(new Set(names))

function GroupCard({ members, onDelete }: { members: ProjectCardData[]; onDelete?: (t: { id: string; name: string }) => void }) {
  const first = members[0]
  const names = cardTitles(members.map(c => c.project))
  const sum = (f: (c: ProjectCardData) => number) => members.reduce((s, c) => s + f(c), 0)
  const remaining = sum(c => c.remaining)
  const over = remaining < 0
  const alerts = sum(c => c.alertCount)
  const nowFy = currentFiscal().year
  const kpi = hasBudgetKpi(first.business)
  const router = useRouter()
  // カードのどこを押しても、全期のダッシュボードへ。リンク・ボタン・文字の選択中は、それぞれの動きを優先する
  const openAll = (e: React.MouseEvent) => {
    if (window.getSelection()?.toString()) return
    if ((e.target as HTMLElement).closest('a,button,input,label')) return
    router.push(`/pjb/${first.project.id}/all`)
  }

  return (
    <div onClick={openAll} style={{ '--pjb-accent': bizColor(first.business) } as React.CSSProperties} className={`pjb-card group cursor-pointer rounded-xl border bg-white p-4 ${over ? 'border-rose-300' : 'border-slate-200'}`}>
      <CardImage projectId={(members.find(c => c.project.image_path) ?? first).project.id} path={members.find(c => c.project.image_path)?.project.image_path} pos={(members.find(c => c.project.image_path) ?? first).project.image_pos} />
      <div className="mb-3">
        <div className="min-w-0">
          <Link href={`/pjb/${first.project.id}/all`} className="block text-[15px] font-semibold text-slate-900 break-words hover:underline">{names.title}</Link>
          <PlaceNames sub={names.sub} address={names.address} />
          <span className="inline-block mt-1 text-[12px] px-2 py-0.5 rounded-full border border-slate-200 bg-white text-slate-600 whitespace-nowrap">{first.business}</span>
          <span className="inline-block mt-1 ml-1.5 text-[12px] px-2 py-0.5 rounded-full border border-slate-200 bg-slate-50 text-slate-600">{members.length}期</span>
          <Link href={`/pjb/${first.project.id}/all`} className="inline-block mt-1 ml-1.5 text-[12px] text-blue-700 hover:underline">全期のダッシュボード ›</Link>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 mt-2">
          {over && <Badge tone="danger">超過</Badge>}
          {alerts > 0 && <Badge tone="info">要対応 {alerts}件</Badge>}
        </div>
      </div>

      {/* 期のある案件は、どの期かに関わらず、全期の担当者をまとめて出す */}
      <Assignees pm={uniqueNames(members.flatMap(c => c.pmNames))} qa={uniqueNames(members.flatMap(c => c.qaNames))} design={uniqueNames(members.flatMap(c => c.designNames))} />
      <div className="mb-3"><Progress budget={sum(c => c.totalBudget)} spent={sum(c => c.executionBudget)} over={over} /></div>

      <div className="rounded-lg border border-slate-100 divide-y divide-slate-100">
        {members.map(c => {
          const st = kpi ? budgetGapStatus(c.totalBudget, c.budgetGap) : 'unset'
          const fy = fiscalYearOf(c.project.sales_month)
          return (
            <Link key={c.project.id} href={`/pjb/${c.project.id}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 hover:bg-slate-50 text-[13px]">
              <span className="font-semibold text-slate-900 w-9">{periodLabelOf(c.project) || '—'}</span>
              <span className={`text-[11.5px] px-1.5 py-0.5 rounded-full border font-medium ${STATUS_PILL[c.project.status]}`}>{c.project.status}</span>
              <span className="text-slate-500">
                {c.project.sales_month ? `売上 ${c.project.sales_month.slice(0, 7).replace('-', '年')}月` : '売上月 未設定'}
              </span>
              {fy === nowFy && <span className="text-[11.5px] text-emerald-700 font-medium">今期売上</span>}
              <span className="ml-auto" />
              {st === 'ok' && <Badge tone="good">予実1%以内</Badge>}
              {(st === 'over' || st === 'under') && <Badge tone={st === 'over' ? 'danger' : 'warning'}>予実1%超</Badge>}
              <GapChip id={c.project.id} />
              {onDelete && <DeleteChip onClick={() => onDelete({ id: c.project.id, name: `${c.project.name} ${periodLabelOf(c.project) || ''}`.trim() })} />}
            </Link>
          )
        })}
      </div>
    </div>
  )
}

// 整理モードで出す「削除」ボタン（カード全体がリンクなので、押してもページは開かない）
function DeleteChip({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={e => { e.preventDefault(); e.stopPropagation(); onClick() }}
      className="text-[12px] px-2 py-0.5 rounded-full border border-rose-300 bg-white text-rose-700 hover:bg-rose-50 whitespace-nowrap"
    >
      削除
    </button>
  )
}

function Badge({ tone, children }: { tone: 'danger' | 'warning' | 'info' | 'good'; children: React.ReactNode }) {
  const cls = {
    danger: 'bg-rose-50 text-rose-700 border-rose-200',
    warning: 'bg-amber-50 text-amber-700 border-amber-200',
    info: 'bg-sky-50 text-sky-700 border-sky-200',
    good: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  }[tone]
  return <span className={`text-[11.5px] px-1.5 py-0.5 rounded-full border font-medium whitespace-nowrap ${cls}`}>{children}</span>
}

function NewProjectModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('')
  const [targetProfit, setTargetProfit] = useState('')
  const [business, setBusiness] = useState('')
  const [salesMonth, setSalesMonth] = useState('')
  const [staff, setStaff] = useState<Record<string, string>>({})
  const [roomCount, setRoomCount] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (!name.trim()) { setError('プロジェクト名は必須です'); return }
    if (!business) { setError('事業を選んでください'); return }
    setSaving(true)
    const { data, error: err } = await supabase.from('pjb_projects').insert({
      name: name.trim(),
      total_budget: 0,
      business,
      // 入力があるものだけ送る（SQLパッチ018の前でも、空のままなら登録できるように）
      ...(salesMonth ? { sales_month: monthInputToDate(salesMonth) } : {}),
      ...Object.fromEntries(STAFF_FIELDS.filter(f => (staff[f.key] || '').trim()).map(f => [f.key, staff[f.key].trim()])),
      target_profit: Number(targetProfit) || 0,
      room_count: Number(roomCount) || 0,
    }).select('id').single()

    if (err || !data) { setError(`作成に失敗しました：${err?.message || '不明なエラー'}`); setSaving(false); return }

    const { error: catErr } = await supabase.from('pjb_budget_categories').insert(
      DEFAULT_CATEGORIES.map(c => ({ project_id: data.id, ...c }))
    )
    if (catErr) { setError(`カテゴリー作成に失敗しました：${catErr.message}`); setSaving(false); return }
    await syncAssignmentsFromNames(data.id, { 進行管理: staff.pm_name, 品質管理: staff.qa_name })
    onCreated(data.id)
  }

  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div className="relative w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl p-5">
        <div className="text-[15px] font-semibold text-slate-900 mb-4">新規プロジェクト</div>
        <div className="grid gap-3">
          <label className="grid gap-1">
            <span className="text-[13px] text-slate-500">プロジェクト名</span>
            <input value={name} onChange={e => setName(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 text-[15px]" placeholder="例）赤坂ウエストビル改修工事" />
          </label>
          <label className="grid gap-1">
            <span className="text-[13px] text-slate-500">事業</span>
            <select value={business} onChange={e => setBusiness(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 text-[15px] bg-white">
              <option value="">選択してください</option>
              {BUSINESSES.map(b => <option key={b} value={b}>{b}</option>)}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="text-[13px] text-slate-500">売上計上月（任意・その月に売上が立つ）</span>
            <input type="month" value={salesMonth} onChange={e => setSalesMonth(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 text-[15px] bg-white" />
          </label>
          <div className="rounded-lg border border-slate-200 p-3 grid gap-2.5">
            <div className="text-[13px] font-semibold text-slate-700">担当者 <span className="font-normal text-slate-400">（任意・あとから編集できます）</span></div>
            {STAFF_FIELDS.map(f => (
              <label key={f.key} className="grid grid-cols-[6rem_1fr] items-center gap-2">
                <span className="text-[13px] text-slate-500">{f.label}</span>
                <input
                  value={staff[f.key] || ''} onChange={e => setStaff(prev => ({ ...prev, [f.key]: e.target.value }))}
                  className="border border-slate-200 rounded-lg px-3 py-1.5 text-[14px]" placeholder="未設定"
                />
              </label>
            ))}
          </div>
          <label className="grid gap-1">
            <span className="text-[13px] text-slate-500">目標利益（円・任意）</span>
            <MoneyInput value={targetProfit} onChange={setTargetProfit} className="border border-slate-200 rounded-lg px-3 py-2 text-[15px]" placeholder="1,700,000" />
          </label>
          <label className="grid gap-1">
            <span className="text-[13px] text-slate-500">総部屋数（任意）</span>
            <input type="number" value={roomCount} onChange={e => setRoomCount(e.target.value)} className="border border-slate-200 rounded-lg px-3 py-2 text-[15px]" placeholder="12" />
          </label>
        </div>
        {error && <p className="text-[13.5px] text-rose-600 mt-2">{error}</p>}
        <div className="flex gap-2 mt-5">
          <button onClick={onClose} className="flex-1 py-2.5 rounded-lg border border-slate-200 text-[14px] text-slate-600">キャンセル</button>
          <button onClick={submit} disabled={saving} className="flex-1 py-2.5 rounded-lg bg-blue-600 text-white text-[14px] font-medium disabled:opacity-50">
            {saving ? '作成中…' : '作成する'}
          </button>
        </div>
      </div>
    </div>
  )
}
