'use client'

import Link from 'next/link'
import { useRouter, usePathname } from 'next/navigation'
import { useEffect, useState } from 'react'
import { authState } from '@/lib/pjb/authState'
import { supabase } from '@/lib/supabase'
import { NavIcon } from './Shell'
import BcsMark from './BcsMark'
import MemberChip from './MemberChip'

// 案件を開く前の、トップ側のページ（案件一覧・年度の売上分析・リソース管理）の共通の枠。
// 案件の中の画面（Shell）と同じ、左のメニューを持つ。
export const TOP_TABS = [
  { key: 'home2', label: 'ホーム', href: '/pjb/home', icon: 'alerts' },
  { key: 'dashboard', label: 'ダッシュボード', href: '/pjb/dashboard', icon: 'dashboard' },
  { key: 'home', label: '案件一覧', href: '/pjb', icon: 'home' },
  { key: 'meeting', label: '全体会議', href: '/pjb/meeting', icon: 'meeting' },
  { key: 'fy', label: '年度の売上分析', href: '/pjb/fy', icon: 'fy' },
  { key: 'resources', label: 'リソース管理', href: '/pjb/resources', icon: 'resources' },
  { key: 'completeness', label: '入力状況', href: '/pjb/completeness', icon: 'completeness' },
  { key: 'reconcile', label: '請求の突合', href: '/pjb/reconcile', icon: 'budget' },
  { key: 'mf', label: '請求書の取り込み', href: '/pjb/mf', icon: 'payments' },
  { key: 'members', label: 'メンバー', href: '/pjb/members', icon: 'investors' },
] as const

// 運営アプリ（別のアプリ）のページ。新しいタブで開く。
export const EXTERNAL_LINKS = [
  { key: 'zesei', label: '是正（運営アプリ）', href: 'https://lcm-inspection-site.vercel.app/#/zesei', icon: 'shield' },
] as const

function ExternalMark() {
  return (
    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="ml-auto shrink-0 opacity-60" aria-hidden="true">
      <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
    </svg>
  )
}

export default function TopShell({ active, children }: { active: typeof TOP_TABS[number]['key']; children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const [checked, setChecked] = useState(authState.checked)

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) router.push(`/login?redirect=${encodeURIComponent(pathname || '/pjb')}`)
      else { authState.checked = true; setChecked(true) }
    })
  }, [router, pathname])

  if (!checked) return <div className="min-h-screen" />

  return (
    <div className="min-h-screen bg-slate-100 print:bg-white">
      {/* PC: 左サイドメニュー */}
      <aside className="hidden lg:flex print:!hidden fixed inset-y-0 left-0 w-60 flex-col bg-[#17382f] border-r border-[#0f2a22] z-20">
        <div className="px-4 pt-5 pb-4 border-b border-white/10">
          <div className="text-[11px] font-mono tracking-wide text-emerald-100/50">BARE NOTE STUDIO</div>
          <div className="mt-2 flex items-center gap-2">
            <BcsMark size={28} />
            <div className="text-[14px] font-semibold text-white leading-tight tracking-[-0.01em] whitespace-nowrap">Budget Control System</div>
          </div>
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-3">
          <div className="px-2 mb-1 text-[12px] font-medium text-emerald-100/50">全体</div>
          {TOP_TABS.map(t => (
            <Link
              key={t.key} href={t.href}
              className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-[14px] transition-colors ${
                active === t.key ? 'bg-[#e2efe8] text-[#17382f] font-semibold' : 'text-emerald-50/90 hover:bg-white/10'
              }`}
            >
              <NavIcon name={t.icon} />
              {t.label}
            </Link>
          ))}
          <div className="px-2 mt-4 mb-1 text-[12px] font-medium text-emerald-100/50">運営アプリ</div>
          {EXTERNAL_LINKS.map(t => (
            <a
              key={t.key} href={t.href} target="_blank" rel="noopener noreferrer" title="運営アプリを新しいタブで開きます"
              className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-[14px] transition-colors text-emerald-50/90 hover:bg-white/10"
            >
              <NavIcon name={t.icon} />
              {t.label}
              <ExternalMark />
            </a>
          ))}
        </nav>
        <MemberChip />
      </aside>

      {/* スマホ・タブレット: 上のタブ */}
      <header className="lg:hidden print:hidden sticky top-0 z-20 bg-white border-b border-slate-200">
        <div className="px-3 h-12 flex items-center gap-2 text-[15px] font-semibold text-slate-900"><BcsMark size={24} />Budget Control System</div>
        <nav className="flex gap-1.5 px-3 pb-2 overflow-x-auto no-scrollbar">
          {TOP_TABS.map(t => (
            <Link
              key={t.key} href={t.href}
              className={`text-[14px] px-3.5 py-2 rounded-full whitespace-nowrap border ${
                active === t.key ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'
              }`}
            >
              {t.label}
            </Link>
          ))}
          {EXTERNAL_LINKS.map(t => (
            <a
              key={t.key} href={t.href} target="_blank" rel="noopener noreferrer"
              className="text-[14px] px-3.5 py-2 rounded-full whitespace-nowrap border bg-white text-slate-600 border-slate-200"
            >
              {t.label} ↗
            </a>
          ))}
        </nav>
      </header>

      <main className="lg:pl-60 print:!pl-0">{children}</main>
    </div>
  )
}
