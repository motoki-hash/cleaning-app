import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import crypto from 'crypto'
import { summarizeCategory, summarizeProject, categorySales } from '@/lib/pjb/calc'
import { normalizeBusiness } from '@/lib/pjb/constants'
import { noStoreFetch } from '@/lib/pjb/mfServer'
import type { Project, BudgetCategory, Order, AdditionalWork, VeItem, SalesItem } from '@/lib/pjb/types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const fetchCache = 'force-no-store'

// 案件の数字（売上・原価と、その内訳）を、案件進捗シートへ渡すための窓口。
//  - シート側の Google Apps Script から、定期的に読まれる（読むだけ。アプリの値は変えない）
//  - 合言葉（環境変数 PJB_SYNC_SECRET）が合わないものは受け付けない
//  - 数字は、案件一覧・年度分析と同じ計算（summarizeProject）で出す
//
// 内訳の行は、シートの「2026年度全案件管理」の行番号に合わせる
//   売上：18 FFE・OSE／19 設計デザイン／20 予備予算／21 PM利益(目標)／22 その他
//   原価：24 FFE／25 追加工事／26 社外設計デザイン／27 分離発注／28 その他
const SALES_ROW: Record<string, number> = {
  'FFE・OSE費用': 18, '設計デザイン費用(社内)': 19, '設計デザイン費用(社外)': 19, 'PJ予備費': 20, 'BNS利益': 21,
  'その他費用': 22, '追加工事': 22, '分離発注': 22,
}
const COST_ROW: Record<string, number> = {
  'FFE・OSE費用': 24, '追加工事': 25, '設計デザイン費用(社外)': 26, '分離発注': 27, 'その他費用': 28,
}

const safeEqual = (a: string, b: string) => {
  const ha = crypto.createHash('sha256').update(a).digest()
  const hb = crypto.createHash('sha256').update(b).digest()
  return crypto.timingSafeEqual(ha, hb)
}

const reply = (status: number, body: Record<string, unknown>) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

// 1000件の上限を超えても、全部読む
async function fetchAllRows<T>(admin: { from: (t: string) => any }, table: string): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from(table).select('*').range(from, from + 999)
    if (error) throw new Error(`${table}: ${error.message}`)
    out.push(...((data || []) as T[]))
    if (!data || data.length < 1000) break
  }
  return out
}

export async function GET(req: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY
  const secret = (process.env.PJB_SYNC_SECRET || '').trim()
  if (!url || !service || !secret) return reply(500, { error: 'サーバーの設定が未完了です（PJB_SYNC_SECRET）' })

  const given = (req.headers.get('x-pjb-sync-secret') || '').trim()
  if (!given || !safeEqual(given, secret)) return reply(401, { error: '合言葉が違います' })

  // 対象の売上月の範囲（例：?from=2026-04&to=2027-03）。省略したときは、すべて
  const q = new URL(req.url).searchParams
  const from = q.get('from') || '0000-00'
  const to = q.get('to') || '9999-99'
  if (!/^\d{4}-\d{2}$|^0000-00$/.test(from) || !/^\d{4}-\d{2}$|^9999-99$/.test(to)) return reply(400, { error: 'from / to は YYYY-MM の形で指定してください' })

  try {
    const admin = createClient(url, service, { auth: { persistSession: false }, global: { fetch: noStoreFetch } })
    const [projects, cats, orders, works, ves, sales] = await Promise.all([
      fetchAllRows<Project>(admin, 'pjb_projects'),
      fetchAllRows<BudgetCategory>(admin, 'pjb_budget_categories'),
      fetchAllRows<Order>(admin, 'pjb_orders'),
      fetchAllRows<AdditionalWork>(admin, 'pjb_additional_works'),
      fetchAllRows<VeItem>(admin, 'pjb_ve_items'),
      fetchAllRows<SalesItem>(admin, 'pjb_sales_items'),
    ])

    const list = projects
      .filter(p => { const ym = String(p.sales_month || '').slice(0, 7); return ym >= from && ym <= to })
      .map(p => {
        const c = cats.filter(x => x.project_id === p.id)
        const summaries = c.map(x => summarizeCategory(x, orders, works, ves))
        const si = sales.filter(x => x.project_id === p.id)
        const totals = summarizeProject(p, c, summaries, si)
        const salesByRow: Record<string, number> = {}
        const costByRow: Record<string, number> = {}
        for (const cat of c.filter(x => x.group_name === 'BNS予算')) {
          const v = categorySales(cat, si)
          if (v) { const r = String(SALES_ROW[cat.name] ?? 22); salesByRow[r] = (salesByRow[r] || 0) + v }
        }
        for (const s of summaries.filter(x => x.category.group_name === 'BNS予算' && x.category.counts_as_cost)) {
          if (s.landingForecast) { const r = String(COST_ROW[s.category.name] ?? 28); costByRow[r] = (costByRow[r] || 0) + s.landingForecast }
        }
        const round = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v)]))
        return {
          id: p.id,
          business: normalizeBusiness(p.business),
          name: p.name,
          period_no: p.period_no ?? null,
          status: p.status,
          sales_month: String(p.sales_month || '').slice(0, 7),
          sales: Math.round(totals.bnsSell),
          cost: Math.round(totals.bnsCost),
          sales_by_row: round(salesByRow),
          cost_by_row: round(costByRow),
        }
      })

    return reply(200, { ok: true, generated_at: new Date().toISOString(), count: list.length, projects: list })
  } catch (e) {
    return reply(500, { error: `読み込みに失敗しました：${e instanceof Error ? e.message : String(e)}` })
  }
}
