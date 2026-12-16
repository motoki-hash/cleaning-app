'use client'

import TopShell from '../components/TopShell'

// 運営アプリの「是正」ページを、この画面の中に表示する（運営アプリ側の画面を、そのまま枠で出す）。
// 表示も編集も、運営アプリと同じ。運営アプリのログインは、最初に1回だけ必要。
const OPS_URL = 'https://lcm-inspection-site.vercel.app/?embed=1#/zesei'
const OPS_OPEN_URL = 'https://lcm-inspection-site.vercel.app/#/zesei'

export default function ZeseiPage() {
  return (
    <TopShell active="zesei">
      <div className="flex flex-col h-[calc(100vh-96px)] lg:h-screen">
        <div className="flex items-center gap-3 px-4 lg:px-6 h-11 shrink-0 bg-white border-b border-slate-200">
          <h1 className="text-[15px] font-semibold text-slate-900">是正（運営アプリ）</h1>
          <span className="text-[12px] text-slate-500 hidden sm:inline">表示も編集も、運営アプリと同じです。最初に、運営アプリのログインが必要です。</span>
          <a href={OPS_OPEN_URL} target="_blank" rel="noopener noreferrer" className="ml-auto text-[13px] text-blue-700 hover:underline whitespace-nowrap">運営アプリで開く ↗</a>
        </div>
        <iframe
          src={OPS_URL}
          title="是正（運営アプリ）"
          className="flex-1 w-full border-0 bg-white"
          allow="clipboard-write; downloads"
        />
      </div>
    </TopShell>
  )
}
