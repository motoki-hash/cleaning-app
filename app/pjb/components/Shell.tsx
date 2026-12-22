'use client'

import Link from 'next/link'
import { useRouter, usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import type { ProjectStatus } from '@/lib/pjb/types'
import { logActivity } from '@/lib/pjb/activity'
import QuickAddSheet from './QuickAddSheet'
import PeriodSwitcher from './PeriodSwitcher'
import MemberChip from './MemberChip'
import { renameGroup } from '@/lib/pjb/periods'
import { InlineText } from './ui'
import { authState } from '@/lib/pjb/authState'
import { getUndoHandlers, useUndoHandlers } from '@/lib/pjb/undo'

// ページを切り替えてもサイドメニューが一瞬消えないように、確認済みの状態と案件名・ステータスを覚えておく
const shellInfo = new Map<string, { name?: string; status?: ProjectStatus; hotel?: string; property?: string }>()

const TABS = [
  { key: 'dashboard', label: 'ダッシュボード', href: '', group: '全体' },
  { key: 'budget', label: '予実管理', href: '/budget', group: '予算' },
  { key: 'cost-ve', label: '追加工事・増減表', href: '/cost-ve', group: '予算' },
  { key: 'schedule', label: 'スケジュール', href: '/schedule', group: '工程' },
  { key: 'orders', label: '発注管理', href: '/orders', group: '発注・支払' },
  { key: 'ffe', label: 'FFE・OSE発注リスト', href: '/ffe', group: '発注・支払' },
  { key: 'payments', label: '支払', href: '/payments', group: '発注・支払' },
  { key: 'investors', label: '投資家請求', href: '/investors', group: '請求' },
  { key: 'recognition', label: '計上・売上請求', href: '/recognition', group: '請求' },
  { key: 'risks', label: 'リスク・決定', href: '/risks', group: 'リスク' },
  { key: 'documents', label: '書類（見積書など）', href: '/documents', group: 'その他' },
  { key: 'history', label: '操作履歴', href: '/history', group: 'その他' },
] as const

type TabKey = typeof TABS[number]['key']
// 案件のメニュー（7項目）。関連する画面は1項目にまとめ、中に入ったら上のタブで切り替える。画面のURLは変えない
const NAV: Array<{ key: string; label: string; icon: TabKey; members: TabKey[] }> = [
  { key: 'overview', label: '概要', icon: 'dashboard', members: ['dashboard'] },
  { key: 'budget', label: '予実・増減', icon: 'budget', members: ['budget', 'cost-ve'] },
  { key: 'schedule', label: 'スケジュール', icon: 'schedule', members: ['schedule'] },
  { key: 'orders', label: '発注・FFE', icon: 'orders', members: ['orders', 'ffe'] },
  { key: 'payments', label: '支払・請求', icon: 'payments', members: ['payments', 'investors', 'recognition'] },
  { key: 'risks', label: 'リスク・決定', icon: 'risks', members: ['risks'] },
  { key: 'documents', label: '書類・履歴', icon: 'documents', members: ['documents', 'history'] },
]
const hrefOfTab = (k: TabKey) => TABS.find(t => t.key === k)?.href ?? ''

const STATUS_PILL: Record<ProjectStatus, string> = {
  '未着手': 'bg-slate-100 text-slate-600 border-slate-300',
  '進行中': 'bg-blue-50 text-blue-700 border-blue-200',
  '完了': 'bg-emerald-50 text-emerald-700 border-emerald-200',
  '保留': 'bg-amber-50 text-amber-700 border-amber-200',
}

// サイドメニュー用の線アイコン
export function NavIcon({ name }: { name: string }) {
  const p = {
    dashboard: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
    budget: <><path d="M4 20V10M10 20V4M16 20v-8M22 20H2" /></>,
    'cost-ve': <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z" />,
    schedule: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
    orders: <><path d="M21 8l-9-5-9 5v8l9 5 9-5z" /><path d="M3 8l9 5 9-5M12 13v8" /></>,
    ffe: <><path d="M5 11V8a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v3" /><path d="M3 13a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v5H3z" /><path d="M6 18v2M18 18v2" /></>,
    payments: <><rect x="3" y="6" width="18" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /></>,
    investors: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M17 5.5a3 3 0 0 1 0 5.8M21.5 20c0-2.6-1.4-4.5-3.5-5.5" /></>,
    risks: <><path d="M12 3l10 18H2z" /><path d="M12 10v5M12 18v.5" /></>,
    completeness: <><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M8 9l1.5 1.5L12 8M8 15l1.5 1.5L12 14M14 9.5h3M14 15.5h3" /></>,
    alerts: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" /><path d="M13.7 20a2 2 0 0 1-3.4 0" /></>,
    history: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    meeting: <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1M9 11l2 2 4-4M9 17h6" /></>,
    home: <><path d="M3 11l9-8 9 8" /><path d="M5 10v10h14V10" /></>,
    fy: <><path d="M3 20h18" /><path d="M5 16l4-5 4 3 6-8" /><circle cx="19" cy="6" r="1.2" /></>,
    resources: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M17 5.5a3 3 0 0 1 0 5.8M21.5 20c0-2.6-1.4-4.5-3.5-5.5" /></>,
    shield: <><path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></>,
    documents: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h6" /></>,
  }[name] ?? null
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">{p}</svg>
  )
}

export default function Shell({
  projectId,
  projectName,
  projectStatus,
  active,
  wide,
  children,
  onQuickAdded,
}: {
  projectId: string
  projectName?: string
  projectStatus?: ProjectStatus
  active: typeof TABS[number]['key'] | 'all'   // 'all' は全期の合計ダッシュボード
  wide?: boolean
  children: React.ReactNode
  onQuickAdded?: () => void
}) {
  const router = useRouter()
  const pathname = usePathname()
  const [showQuickAdd, setShowQuickAdd] = useState(false)
  const [checked, setChecked] = useState(authState.checked)
  const [status, setStatus] = useState<ProjectStatus | undefined>(projectStatus ?? shellInfo.get(projectId)?.status)
  const [rawName, setRawName] = useState(projectName ?? shellInfo.get(projectId)?.name)
  // 左上に出す名前は、ホテル名が基本。なければ物件名、どちらもなければ案件名
  const [hotel, setHotel] = useState(shellInfo.get(projectId)?.hotel ?? '')
  const [property, setProperty] = useState(shellInfo.get(projectId)?.property ?? '')
  const name = rawName ? (hotel || property || rawName) : rawName
  useEffect(() => {
    let alive = true
    supabase.from('pjb_projects').select('hotel_name,property_name').eq('id', projectId).maybeSingle().then(({ data }) => {
      if (!alive || !data) return   // 列がまだない（SQL実行前）ときは、案件名のまま
      const h = (data.hotel_name ?? '').trim(), pr = (data.property_name ?? '').trim()
      setHotel(h); setProperty(pr)
      shellInfo.set(projectId, { ...shellInfo.get(projectId), hotel: h, property: pr })
    })
    return () => { alive = false }
  }, [projectId])
  const undoH = useUndoHandlers()

  // ⌘Z（Ctrl+Z）で元に戻す／⌘⇧Z（Ctrl+Y）でやり直す。入力欄の中では、文字の取り消しを優先する
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return
      const k = e.key.toLowerCase()
      if (k !== 'z' && k !== 'y') return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      const h = getUndoHandlers()
      if (!h) return
      e.preventDefault()
      if (k === 'y' || e.shiftKey) { if (h.canRedo) h.redo() }
      else if (h.canUndo) h.undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => { if (projectStatus) { setStatus(projectStatus); shellInfo.set(projectId, { ...shellInfo.get(projectId), status: projectStatus }) } }, [projectStatus, projectId])
  useEffect(() => { if (projectName) { setRawName(projectName); shellInfo.set(projectId, { ...shellInfo.get(projectId), name: projectName }) } }, [projectName, projectId])

  const renameProject = async (next: string) => {
    const prev = name
    const value = next.trim()
    if (!value) return
    // 左上の名前の元になっている欄を直す：ホテル名があればホテル名、なければ物件名、どちらもなければ案件名（これまでどおり）
    if (hotel || property) {
      const col = hotel ? 'hotel_name' : 'property_name'
      const label = hotel ? 'ホテル名' : '物件名'
      const setter = hotel ? setHotel : setProperty
      setter(value)
      const { error } = await supabase.from('pjb_projects').update({ [col]: value }).eq('id', projectId)
      if (error) { setter(prev ?? ''); alert(`${label}の変更に失敗しました：${error.message}`); return }
      shellInfo.set(projectId, { ...shellInfo.get(projectId), [hotel ? 'hotel' : 'property']: value })
      await logActivity({ projectId, action: 'update', entityType: 'project', entityLabel: label, before: prev ?? '', after: value })
      onQuickAdded?.()
      return
    }
    setRawName(value)
    const message = await renameGroup(projectId, value)   // 期がある案件は、全ての期の名前をそろえる
    if (message) {
      setRawName(prev)
      alert(`物件名の変更に失敗しました：${message}`)
      return
    }
    await logActivity({ projectId, action: 'update', entityType: 'project', entityLabel: '物件名', before: prev ?? '', after: value })
    onQuickAdded?.()
  }

  // 案件のステータス（進行中／完了／保留）は人が判断して切り替える
  const changeStatus = async (next: ProjectStatus) => {
    if (!status || next === status) return
    const prev = status
    setStatus(next)
    const { error } = await supabase.from('pjb_projects').update({
      status: next,
      completed_at: next === '完了' ? new Date().toISOString().slice(0, 10) : null,
      updated_at: new Date().toISOString(),
    }).eq('id', projectId)
    if (error) {
      setStatus(prev)
      alert(`ステータスの変更に失敗しました：${error.message}`)
      return
    }
    await logActivity({ projectId, action: 'update', entityType: 'project', entityLabel: '案件ステータス', before: prev, after: next })
    onQuickAdded?.()
  }

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) {
        router.push(`/login?redirect=${encodeURIComponent(pathname || '/pjb')}`)
      } else {
        authState.checked = true
        setChecked(true)
      }
    })
  }, [router, pathname])

  const activeHref = TABS.find(t => t.key === active)?.href ?? ''
  const isAll = active === 'all'
  const group = NAV.find(n => n.members.includes(active as TabKey))

  if (!checked) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-slate-400">読み込み中…</div>
  }

  const statusSelect = status && (
    <select
      value={status}
      onChange={e => changeStatus(e.target.value as ProjectStatus)}
      aria-label="案件ステータス"
      className={`text-[13px] px-2.5 py-1 rounded-full border font-medium whitespace-nowrap ${STATUS_PILL[status]}`}
    >
      <option value="未着手">未着手</option>
      <option value="進行中">進行中</option>
      <option value="完了">完了</option>
      <option value="保留">保留</option>
    </select>
  )

  return (
    <div className="min-h-screen bg-slate-100 pb-24 print:min-h-0 print:pb-0 print:bg-white">
      {/* PC: 左サイドメニュー（lg以上のみ表示） */}
      <aside className="pjb-chrome hidden lg:flex print:!hidden fixed inset-y-0 left-0 w-60 flex-col bg-[#17382f] border-r border-[#0f2a22] z-20">
        <div className="px-4 pt-4 pb-4 border-b border-white/10">
          <Link href="/pjb" className="text-[13px] text-emerald-100/70 hover:text-white">‹ 案件一覧</Link>
          <div className="mt-3 flex items-start gap-1.5 text-[16px] font-semibold text-white leading-snug break-words">
            {name ? <InlineText value={name} onCommit={renameProject} className="!whitespace-normal !overflow-visible hover:!bg-white/10" inputClassName="!bg-white !text-slate-900 !w-full" /> : 'プロジェクト'}
            {name && <span className="text-[12px] font-normal text-emerald-100/50 mt-0.5 whitespace-nowrap">✎ 編集</span>}
          </div>
          <div className="mt-2">{statusSelect}</div>
          <PeriodSwitcher projectId={projectId} pageHref={activeHref} isAll={isAll} variant="side" />
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-3">
          {NAV.map(n => (
            <Link
              key={n.key}
              href={`/pjb/${projectId}${hrefOfTab(n.members[0])}`}
              className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-[14px] transition-colors ${
                n.members.includes(active as TabKey)
                  ? 'bg-[#e2efe8] text-[#17382f] font-semibold'
                  : 'text-emerald-50/90 hover:bg-white/10'
              }`}
            >
              <NavIcon name={n.icon} />
              {n.label}
            </Link>
          ))}
        </nav>
        <MemberChip />
        <div className="px-3 py-3 border-t border-white/10 flex gap-2">
          <button
            onClick={() => undoH?.undo()} disabled={!undoH?.canUndo} title="元に戻す（⌘Z / Ctrl+Z）"
            className="flex-1 text-[13px] py-2 rounded-lg border border-white/20 text-emerald-50 hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent"
          >↶ 元に戻す</button>
          <button
            onClick={() => undoH?.redo()} disabled={!undoH?.canRedo} title="やり直す（⌘⇧Z / Ctrl+Y）"
            className="flex-1 text-[13px] py-2 rounded-lg border border-white/20 text-emerald-50 hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent"
          >↷ やり直す</button>
        </div>
      </aside>

      {/* スマホ・タブレット: 上部ヘッダー＋横スクロールのタブ */}
      <header className="pjb-chrome lg:hidden print:hidden sticky top-0 z-20 bg-white border-b border-slate-200">
        <div className="flex items-center gap-2 px-3 h-12">
          <Link href="/pjb" className="text-slate-400 hover:text-slate-600 px-1 text-lg leading-none">‹</Link>
          <div className="flex-1 min-w-0">
            <div className="text-[15px] font-semibold text-slate-900 truncate">
              {name ? <InlineText value={name} onCommit={renameProject} className="max-w-full" /> : 'プロジェクト'}
            </div>
          </div>
          <button onClick={() => undoH?.undo()} disabled={!undoH?.canUndo} aria-label="元に戻す" className="px-1.5 text-[17px] text-slate-500 disabled:opacity-25">↶</button>
          <button onClick={() => undoH?.redo()} disabled={!undoH?.canRedo} aria-label="やり直す" className="px-1.5 text-[17px] text-slate-500 disabled:opacity-25">↷</button>
          {statusSelect}
        </div>
        <PeriodSwitcher projectId={projectId} pageHref={activeHref} isAll={isAll} variant="top" />
        <nav className="flex gap-1.5 px-3 pb-2 overflow-x-auto no-scrollbar">
          {NAV.map(n => (
            <Link
              key={n.key}
              href={`/pjb/${projectId}${hrefOfTab(n.members[0])}`}
              className={`text-[14px] px-3.5 py-2 rounded-full whitespace-nowrap border transition-colors ${
                n.members.includes(active as TabKey)
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white text-slate-600 border-slate-200'
              }`}
            >
              {n.label}
            </Link>
          ))}
        </nav>
      </header>

      <main className="pjb-main lg:pl-60 print:!pl-0">
        <div className={`${wide ? '' : 'max-w-[1240px]'} mx-auto px-3 sm:px-5 lg:px-8 pt-4 lg:pt-7 print:max-w-none print:px-0 print:pt-0`}>
          {group && group.members.length > 1 && (
            <div className="print:hidden flex flex-wrap gap-x-1 mb-4 border-b border-slate-200">
              {group.members.map(k => (
                <Link key={k} href={`/pjb/${projectId}${hrefOfTab(k)}`} className={`px-4 py-2 text-[14px] -mb-px border-b-2 ${active === k ? 'border-slate-900 text-slate-900 font-semibold' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
                  {TABS.find(t => t.key === k)?.label}
                </Link>
              ))}
            </div>
          )}
          {children}
        </div>
      </main>

      <button
        onClick={() => setShowQuickAdd(true)}
        className="pjb-chrome print:hidden fixed bottom-5 right-5 w-14 h-14 rounded-full bg-blue-600 text-white text-2xl shadow-lg shadow-slate-900/20 flex items-center justify-center z-30 active:scale-95 transition-transform"
        aria-label="クイック入力"
      >
        ＋
      </button>

      {showQuickAdd && (
        <QuickAddSheet
          projectId={projectId}
          onClose={() => setShowQuickAdd(false)}
          onSaved={() => { setShowQuickAdd(false); onQuickAdded?.() }}
        />
      )}
    </div>
  )
}
