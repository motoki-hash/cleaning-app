'use client'

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { useParams } from 'next/navigation'
import Shell from '../../components/Shell'
import { KpiCard, SectionTitle } from '../../components/ui'
import { supabase } from '@/lib/supabase'
import { useProjectData } from '@/lib/pjb/useProjectData'
import { logActivity } from '@/lib/pjb/activity'
import { currentMemberName } from '@/lib/pjb/member'
import { formatYen, formatSignedYen } from '@/lib/pjb/format'
import { invoiceCodeOf } from '@/lib/pjb/mfCode'
import { billingDue } from '@/lib/pjb/completeness'
import ReconStrip from '../../components/ReconStrip'
import { recognitionSummary, monthOfDate, inclOf, paySummary, payState, PAY_LABEL, type PayState, type SalesInvoice } from '@/lib/pjb/recognition'

const BUCKET = 'pjb-files'   // 書類機能と同じ、非公開の保存先
const MAX_PDF_MB = 10
const monthText = (d: string | null | undefined) => (d ? `${d.slice(0, 4)}年${Number(d.slice(5, 7))}月` : '未設定')
const toNum = (v: string) => { const n = Number(v.replace(/[,\s¥￥円]/g, '')); return isFinite(n) ? n : 0 }
const inp = 'px-2 py-1.5 rounded-md border border-slate-300 text-[13px] bg-white'

export default function RecognitionPage() {
  const { id } = useParams<{ id: string }>()
  const { project, categories, orders, salesItems, loading, notFound, reload } = useProjectData(id)
  const [invoices, setInvoices] = useState<SalesInvoice[]>([])
  const [invReady, setInvReady] = useState(true)       // false＝SQLパッチ048がまだ
  const [confirming, setConfirming] = useState(false)

  const loadInvoices = useCallback(async () => {
    const r = await supabase.from('pjb_sales_invoices').select('*').eq('project_id', id).order('invoice_date', { nullsFirst: false }).order('created_at')
    if (r.error) { setInvReady(false); setInvoices([]); return }
    setInvReady(true); setInvoices((r.data || []) as SalesInvoice[])
  }, [id])
  useEffect(() => { loadInvoices() }, [loadInvoices])

  const sum = useMemo(() => project ? recognitionSummary(project, categories, orders, salesItems, invoices) : null, [project, categories, orders, salesItems, invoices])
  const pay = useMemo(() => paySummary(invoices), [invoices])

  if (notFound) return <div className="p-8 text-center text-slate-400 text-[14px]">プロジェクトが見つかりません</div>
  if (loading || !project || !sum) return <Shell projectId={id} active="recognition"><p className="text-center text-[14px] text-slate-400 py-10">読み込み中…</p></Shell>

  const colsReady = project.recognition_status !== undefined          // 案件の列（パッチ048）
  const confirmed = project.recognition_status === '確定'
  const hasWarn = sum.checks.some(c => !c.ok)

  const saveProject = async (patch: Record<string, unknown>) => {
    const { error } = await supabase.from('pjb_projects').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id)
    if (error) { alert(`保存に失敗しました：${error.message}（SQLパッチ048を実行していない場合は、先に実行してください）`); return false }
    return true
  }

  // 引渡日を入れたら、計上月をその月にそろえる（ずれるときは確認する）
  const setHandover = async (date: string) => {
    const d = date || null
    const patch: Record<string, unknown> = { handover_date: d }
    const next = monthOfDate(d)
    if (next && next !== project.sales_month) {
      const ok = confirm(`引渡日（${d}）の月に合わせて、売上計上月を ${monthText(project.sales_month)} から ${monthText(next)} に変えますか？\n売上分析（年度・月別）で、この案件の売上が入る月が変わります。${confirmed ? '\n※計上確定済みの案件です。' : ''}\n\n「キャンセル」を押すと、引渡日だけ保存して、計上月は今のままにします（画面にずれの注意が出ます）。`)
      if (ok) patch.sales_month = next
    }
    if (!(await saveProject(patch))) return
    await logActivity({ projectId: id, action: 'update', entityType: 'project', entityLabel: '引渡日', before: project.handover_date ?? '', after: d ?? '' })
    if (patch.sales_month) await logActivity({ projectId: id, action: 'update', entityType: 'project', entityLabel: '売上計上月（引渡日から）', before: project.sales_month ?? '', after: String(patch.sales_month) })
    reload()
  }

  const doConfirm = async (reason: string) => {
    const by = currentMemberName() ?? '（名前未選択）'
    const ok = await saveProject({
      recognition_status: '確定', recognized_at: new Date().toISOString(), recognized_by: by,
      recognition_note: reason.trim() || null, recognized_sales: sum.sales, recognized_cost: sum.costPlanned,
    })
    if (!ok) return
    await logActivity({ projectId: id, action: 'update', entityType: 'project', entityLabel: '計上確定', before: '予定', after: `確定（${monthText(project.sales_month)}・売上 ${Math.round(sum.sales)}${reason.trim() ? `・理由：${reason.trim()}` : ''}）` })
    setConfirming(false); reload()
  }
  const undoConfirm = async () => {
    if (!confirm('計上確定を取り消して、「予定」に戻しますか？\n（経理会社にすでに共有している場合は、取り消したことも連絡してください）')) return
    const ok = await saveProject({ recognition_status: '予定', recognized_at: null, recognized_by: null, recognition_note: null, recognized_sales: null, recognized_cost: null })
    if (!ok) return
    await logActivity({ projectId: id, action: 'update', entityType: 'project', entityLabel: '計上確定の取り消し', before: '確定', after: '予定' })
    reload()
  }

  return (
    <Shell projectId={id} projectName={project.name} projectStatus={project.status} active="recognition" onQuickAdded={reload}>
      {!colsReady && <Notice tone="warn">計上の情報を入れる列がまだありません。<code className="px-1 bg-white rounded">supabase-pj-budget-patch-048.sql</code> を Supabase の SQL Editor で実行してください。</Notice>}
      {!invReady && <Notice tone="warn">売上請求を入れる表がまだありません。<code className="px-1 bg-white rounded">supabase-pj-budget-patch-048.sql</code> を実行してください。</Notice>}

      {confirmed && (sum.salesDrift || sum.costDrift) ? (
        <Notice tone="danger">
          計上を確定したあとで、金額が変わっています。
          {sum.salesDrift ? ` 売上：確定時 ${formatYen(project.recognized_sales)} → 今 ${formatYen(sum.sales)}（${formatSignedYen(sum.salesDrift)}）。` : ''}
          {sum.costDrift ? ` 原価予定：確定時 ${formatYen(project.recognized_cost)} → 今 ${formatYen(sum.costPlanned)}（${formatSignedYen(sum.costDrift)}）。` : ''}
          経理会社に共有した内容と違っていないか確認してください。
        </Notice>
      ) : null}

      <ReconStrip sales={sum.sales} invoicedExcl={sum.invoicedExcl} receivedIncl={pay.received} />

      <SectionTitle>計上 <span className="text-[12px] font-normal text-slate-400 ml-1">金額はすべて税別・BNS予算の項目だけ（BNS外予算は入りません）</span></SectionTitle>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <KpiCard label="BNS売上（売上項目の合計）" value={formatYen(sum.sales)} />
        <KpiCard label="BNS原価予定（BNS予算・原価の最新予算）" value={formatYen(sum.costPlanned)} />
        <KpiCard label="BNS原価実績（発注済み以降の発注）" value={formatYen(sum.costActual)} sub={`${sum.costOrders.length}件の発注`} />
        <KpiCard label="粗利（予定／実績）" value={formatYen(sum.profitPlanned)} sub={`実績ベース ${formatYen(sum.profitActual)}`} tone={sum.profitPlanned < 0 ? 'danger' : 'good'} />
        <KpiCard label="請求済合計（税抜）" value={formatYen(sum.invoicedExcl)} sub={`税込 ${formatYen(sum.invoicedIncl)}`} />
        <KpiCard label="入金済合計（税込）" value={formatYen(pay.received)} sub={`請求 ${formatYen(pay.invoiced)} のうち`} tone={pay.invoiced > 0 && pay.unpaid === 0 ? 'good' : 'default'} />
        <KpiCard label="未入金（税込）" value={formatYen(pay.unpaid)} sub={pay.overdueCount > 0 ? `期日超過 ${pay.overdueCount}件・${formatYen(pay.overdueAmount)}` : '期日超過なし'} tone={pay.overdueCount > 0 ? 'danger' : 'default'} />
        <KpiCard label="前受金残高（計上前の入金）" value={sum.advanceBalance === null ? '—' : formatYen(sum.advanceBalance)} sub={sum.advanceBalance === null ? '計上確定済みのため対象外' : '引渡前の入金は、売上ではなく前受金'} tone={sum.advanceBalance ? 'warning' : 'default'} />
        <KpiCard label="売上の未請求（売上−請求・税抜）" value={formatSignedYen(Math.round(sum.sales - sum.invoicedExcl))} tone={Math.round(sum.sales - sum.invoicedExcl) === 0 ? 'good' : 'warning'} />
      </div>

      <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div>
            <div className="text-[12px] text-slate-500">計上月</div>
            <div className="text-[16px] font-semibold text-slate-900">{monthText(project.sales_month)}</div>
          </div>
          <label className="grid gap-1">
            <span className="text-[12px] text-slate-500">完了・引渡日</span>
            <input type="date" disabled={!colsReady} value={project.handover_date ?? ''} onChange={e => setHandover(e.target.value)} className={`${inp} ${!project.handover_date && billingDue(project.sales_month) ? '!border-amber-400 !bg-amber-50' : ''}`} />
            {!project.handover_date && billingDue(project.sales_month) && <span className="ml-1.5 px-1.5 py-px rounded bg-amber-100 text-amber-800 text-[11px] font-medium">要入力</span>}
          </label>
          <div>
            <div className="text-[12px] text-slate-500">状態</div>
            <span className={`inline-block text-[13px] px-2.5 py-0.5 rounded-full border ${confirmed ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-50 text-slate-600 border-slate-200'}`}>{confirmed ? '確定 ✓' : '予定'}</span>
          </div>
          {confirmed && (
            <div className="text-[12.5px] text-slate-500">
              {project.recognized_at ? new Date(project.recognized_at).toLocaleString('ja-JP') : ''}　{project.recognized_by ?? ''}
              {project.recognition_note && <div className="text-amber-800">確定時の理由：{project.recognition_note}</div>}
            </div>
          )}
          <div className="ml-auto flex gap-2">
            {confirmed
              ? <button onClick={undoConfirm} className="px-3 py-1.5 rounded-md border border-slate-300 bg-white text-slate-700 text-[13px] hover:bg-slate-50">確定を取り消す</button>
              : <button disabled={!colsReady} onClick={() => setConfirming(true)} className="px-3.5 py-1.5 rounded-md bg-blue-600 text-white text-[13px] font-medium disabled:opacity-40">計上を確定する</button>}
          </div>
        </div>
        {project.handover_date && monthOfDate(project.handover_date) !== project.sales_month && (
          <p className="mt-3 text-[12.5px] text-amber-800">引渡日の月（{monthText(project.handover_date)}）と、計上月（{monthText(project.sales_month)}）が違います。会計ルールは、引渡月に計上です。計上月は、案件情報で直せます。</p>
        )}
        <ul className="mt-3 grid gap-1">
          {sum.checks.map(c => (
            <li key={c.key} className="text-[12.5px] flex gap-2">
              <span className={c.ok ? 'text-emerald-600' : 'text-amber-600'}>{c.ok ? '✓' : '!'}</span>
              <span className="text-slate-700">{c.label}</span><span className="text-slate-400">{c.detail}</span>
            </li>
          ))}
        </ul>
      </div>

      <SectionTitle action={<a href="/pjb/mf" className="text-[13px] text-slate-500 hover:text-slate-800">マネーフォワード連携 ›</a>}>売上請求 <span className="text-[12px] font-normal text-slate-400 ml-1">分割請求は、複数行で登録できます（税抜・税込とも）</span></SectionTitle>
      <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 mb-2 flex flex-wrap items-center gap-2 text-[12.5px] text-slate-600">
        <span>この案件の請求書コード：</span>
        <code className="px-1.5 py-0.5 bg-slate-100 rounded text-[13px] font-semibold text-slate-800">{invoiceCodeOf(id)}</code>
        <button onClick={() => navigator.clipboard?.writeText(invoiceCodeOf(id)).then(() => alert('コピーしました。マネーフォワードの請求書の「メモ」に貼ってください'))} className="px-2 py-0.5 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50">コピー</button>
        <span className="text-slate-400">マネーフォワードで請求書を作るとき、「メモ」に貼ると、取り込み時に、この案件の売上請求へ自動で入ります</span>
      </div>
      {invReady ? (
        <InvoiceSection projectId={id} invoices={invoices} salesItems={(salesItems ?? []).filter(s => categories.find(c => c.id === s.category_id)?.group_name === 'BNS予算')} onChanged={loadInvoices} />
      ) : null}

      {confirming && <ConfirmModal sum={sum} onCancel={() => setConfirming(false)} onOk={doConfirm} month={monthText(project.sales_month)} warn={hasWarn} />}
    </Shell>
  )
}

const PAY_TONE: Record<PayState, string> = {
  paid: 'bg-emerald-50 text-emerald-700 border-emerald-200', partial: 'bg-amber-50 text-amber-800 border-amber-200',
  overdue: 'bg-rose-50 text-rose-700 border-rose-200', unpaid: 'bg-slate-50 text-slate-600 border-slate-200',
}
function PayPill({ state }: { state: PayState }) {
  return <span className={`text-[11.5px] px-2 py-0.5 rounded-full border whitespace-nowrap ${PAY_TONE[state]}`}>{PAY_LABEL[state]}</span>
}

function Notice({ tone, children }: { tone: 'warn' | 'danger'; children: React.ReactNode }) {
  return <div className={`mb-4 rounded-lg border px-3 py-2 text-[13px] ${tone === 'danger' ? 'border-rose-300 bg-rose-50 text-rose-800' : 'border-amber-300 bg-amber-50 text-amber-800'}`}>{children}</div>
}

function ConfirmModal({ sum, month, warn, onCancel, onOk }: { sum: ReturnType<typeof recognitionSummary>; month: string; warn: boolean; onCancel: () => void; onOk: (reason: string) => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center px-3" onClick={onCancel}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-5" onClick={e => e.stopPropagation()}>
        <div className="text-[16px] font-bold text-slate-900 mb-1">計上を確定する</div>
        <p className="text-[13px] text-slate-600 mb-3">計上月 {month}／BNS売上 {formatYen(sum.sales)}／BNS原価予定 {formatYen(sum.costPlanned)} で確定します。</p>
        <ul className="grid gap-1.5 mb-3">
          {sum.checks.map(c => (
            <li key={c.key} className={`text-[13px] rounded-md px-2.5 py-1.5 border ${c.ok ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
              <b>{c.ok ? '✓' : '!'}</b> {c.label}<div className="text-[12px] opacity-80">{c.detail}</div>
            </li>
          ))}
        </ul>
        {warn && (
          <label className="grid gap-1 mb-3">
            <span className="text-[12.5px] text-amber-900">確認が済んでいない項目があります。このまま確定する理由を入れてください（必須）</span>
            <textarea value={reason} onChange={e => setReason(e.target.value)} rows={3} className={`${inp} w-full`} placeholder="例：請求書は来週届く予定。金額は確定済み" />
          </label>
        )}
        <div className="flex justify-end gap-2">
          <button onClick={onCancel} className="px-3 py-1.5 rounded-md border border-slate-300 text-[13px] text-slate-700">やめる</button>
          <button disabled={busy || (warn && !reason.trim())} onClick={async () => { setBusy(true); await onOk(reason); setBusy(false) }}
            className="px-3.5 py-1.5 rounded-md bg-blue-600 text-white text-[13px] font-medium disabled:opacity-40">{busy ? '保存中…' : '確定する'}</button>
        </div>
      </div>
    </div>
  )
}

type Draft = { invoice_no: string; invoice_date: string; excl: string; incl: string; due_date: string; sales_item_id: string; notes: string }
const EMPTY: Draft = { invoice_no: '', invoice_date: '', excl: '', incl: '', due_date: '', sales_item_id: '', notes: '' }

function InvoiceSection({ projectId, invoices, salesItems, onChanged }: {
  projectId: string; invoices: SalesInvoice[]; salesItems: Array<{ id: string; title: string; amount: number }>; onChanged: () => void
}) {
  const [d, setD] = useState<Draft>(EMPTY)
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [inclTouched, setInclTouched] = useState(false)

  const add = async () => {
    const excl = toNum(d.excl), incl = toNum(d.incl) || inclOf(excl)
    if (!(excl > 0 || incl > 0)) { alert('金額を入れてください'); return }
    const no = d.invoice_no.trim()
    if (no && invoices.some(i => i.invoice_no.trim() === no) && !confirm(`請求書番号「${no}」は、すでに登録されています。二重に入れていませんか？\nそれでも追加しますか？`)) return
    if (file && file.size > MAX_PDF_MB * 1024 * 1024) { alert(`PDFが大きすぎます（${MAX_PDF_MB}MBまで）`); return }
    setBusy(true)
    const invId = crypto.randomUUID()
    let path: string | null = null
    if (file) {
      path = `sales-invoices/${projectId}/${invId}.pdf`
      const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: 'application/pdf', upsert: false })
      if (up.error) { setBusy(false); alert(`PDFを保存できませんでした：${up.error.message}`); return }
    }
    const { error } = await supabase.from('pjb_sales_invoices').insert({
      id: invId, project_id: projectId, sales_item_id: d.sales_item_id || null, invoice_no: no, invoice_date: d.invoice_date || null,
      amount_excl: excl || Math.round(incl / 1.1), amount_incl: incl, due_date: d.due_date || null, notes: d.notes.trim(),
      file_path: path, file_name: file ? file.name : null,
    })
    if (error) {
      if (path) await supabase.storage.from(BUCKET).remove([path])
      setBusy(false); alert(`保存に失敗しました：${error.message}`); return
    }
    await logActivity({ projectId, action: 'create', entityType: 'sales_invoice', entityLabel: `売上請求${no ? ` ${no}` : ''}`, after: excl || incl })
    setD(EMPTY); setFile(null); setInclTouched(false); setBusy(false); onChanged()
  }

  const patch = async (inv: SalesInvoice, p: Partial<SalesInvoice>, label: string, before: unknown, after: unknown) => {
    const { error } = await supabase.from('pjb_sales_invoices').update({ ...p, updated_at: new Date().toISOString() }).eq('id', inv.id)
    if (error) { alert(`保存に失敗しました：${error.message}`); return }
    await logActivity({ projectId, action: 'update', entityType: 'sales_invoice', entityLabel: `売上請求${inv.invoice_no ? ` ${inv.invoice_no}` : ''} ${label}`, before: before as string, after: after as string })
    onChanged()
  }
  const del = async (inv: SalesInvoice) => {
    if (!confirm(`売上請求${inv.invoice_no ? `（${inv.invoice_no}）` : ''} ${formatYen(inv.amount_excl)}（税抜）を削除しますか？`)) return
    const { error } = await supabase.from('pjb_sales_invoices').delete().eq('id', inv.id)
    if (error) { alert(`削除に失敗しました：${error.message}`); return }
    if (inv.file_path) await supabase.storage.from(BUCKET).remove([inv.file_path])
    await logActivity({ projectId, action: 'delete', entityType: 'sales_invoice', entityLabel: `売上請求${inv.invoice_no ? ` ${inv.invoice_no}` : ''}`, before: inv.amount_excl })
    onChanged()
  }
  const open = async (inv: SalesInvoice) => {
    if (!inv.file_path) return
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(inv.file_path, 120)
    if (error || !data) { alert(`PDFを開けませんでした：${error?.message ?? ''}`); return }
    window.open(data.signedUrl, '_blank', 'noopener')
  }
  const attach = async (inv: SalesInvoice, f: File | undefined | null) => {
    if (!f) return
    if (f.size > MAX_PDF_MB * 1024 * 1024) { alert(`PDFが大きすぎます（${MAX_PDF_MB}MBまで）`); return }
    const path = `sales-invoices/${projectId}/${inv.id}.pdf`
    const up = await supabase.storage.from(BUCKET).upload(path, f, { contentType: 'application/pdf', upsert: true })
    if (up.error) { alert(`PDFを保存できませんでした：${up.error.message}`); return }
    await patch(inv, { file_path: path, file_name: f.name }, 'PDF', inv.file_name ?? '', f.name)
  }

  // マネーフォワードの請求書のPDF：アプリには保存せず、見るときに、マネーフォワードから取って開く
  const openMf = async (inv: SalesInvoice) => {
    const { data: ses } = await supabase.auth.getSession()
    const r = await fetch('/api/pjb/mf/pdf', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ses.session?.access_token ?? ''}` }, body: JSON.stringify({ mf_id: inv.mf_billing_id }) })
    if (!r.ok) { const j = await r.json().catch(() => ({})); alert(`PDFを開けませんでした：${j.error ?? r.status}`); return }
    window.open(URL.createObjectURL(await r.blob()), '_blank', 'noopener')
  }
  // 取り込んだ請求書を、この案件から外す（取り込み箱に戻る。請求書コードがメモに残っていれば、次の取り込みで、また入る）
  const unlinkMf = async (inv: SalesInvoice) => {
    if (!confirm(`この請求書（${inv.invoice_no || '番号なし'}）を、この案件から外して、取り込み箱に戻しますか？\n（メモに請求書コードが残っていると、次の取り込みで、また入ります）`)) return
    const { data: ses } = await supabase.auth.getSession()
    const r = await fetch('/api/pjb/mf/assign', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ses.session?.access_token ?? ''}` }, body: JSON.stringify({ mf_id: inv.mf_billing_id, project_id: null }) })
    if (!r.ok) { const j = await r.json().catch(() => ({})); alert(`外せませんでした：${j.error ?? r.status}`); return }
    await logActivity({ projectId, action: 'delete', entityType: 'sales_invoice', entityLabel: `売上請求${inv.invoice_no ? ` ${inv.invoice_no}` : ''}（マネーフォワード）を外した`, before: inv.amount_excl })
    onChanged()
  }

  const itemTitle = (sid: string | null) => salesItems.find(s => s.id === sid)?.title ?? ''

  return (
    <div className="grid gap-3">
      {invoices.length === 0 ? <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-6 text-center text-[13.5px] text-slate-400">売上請求は、まだ登録されていません</div> : (
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <table className="min-w-full text-[12.5px]">
            <thead><tr className="text-slate-500 text-[12px] bg-slate-50">
              {['入金', '請求書番号', '請求日', '税抜', '税込', '入金予定日', '入金日', '入金額', '売上項目', 'メモ', ''].map(h => <th key={h} className="text-left font-medium px-2 py-2 whitespace-nowrap">{h}</th>)}
            </tr></thead>
            <tbody>
              {invoices.map(inv => (
                <Fragment key={inv.id}>
                  <tr className="border-t border-slate-100">
                    <td className="px-1.5 py-1"><PayPill state={payState(inv)} />{inv.mf_billing_id && <div className="text-[10.5px] text-slate-400 mt-0.5 whitespace-nowrap">{inv.received_amount ? '入金済（MF）' : ''}</div>}</td>
                    {inv.mf_billing_id ? (<>
                    <td className="px-1.5 py-1.5 whitespace-nowrap">{inv.invoice_no || '—'}<div className="text-[10.5px] text-slate-400">マネーフォワード クラウド請求書から取得</div></td>
                    <td className="px-1.5 py-1.5 whitespace-nowrap">{inv.invoice_date ?? '—'}</td>
                    <td className="px-1.5 py-1.5 text-right tabular-nums">{formatYen(inv.amount_excl)}</td>
                    <td className="px-1.5 py-1.5 text-right tabular-nums">{formatYen(inv.amount_incl)}</td>
                    <td className="px-1.5 py-1.5 whitespace-nowrap">{inv.due_date ?? '—'}</td>
                    <td className="px-1.5 py-1.5 text-slate-400">—</td>
                    <td className="px-1.5 py-1.5 text-right tabular-nums">{inv.received_amount ? formatYen(inv.received_amount) : ''}</td>
                    </>) : (<>
                    <td className="px-1.5 py-1"><Txt value={inv.invoice_no} w="w-28" onCommit={v => patch(inv, { invoice_no: v }, '番号', inv.invoice_no, v)} /></td>
                    <td className="px-1.5 py-1"><Dt value={inv.invoice_date} onCommit={v => patch(inv, { invoice_date: v }, '請求日', inv.invoice_date ?? '', v ?? '')} /></td>
                    <td className="px-1.5 py-1"><Money value={inv.amount_excl} onCommit={v => patch(inv, inclOf(inv.amount_excl) === inv.amount_incl ? { amount_excl: v, amount_incl: inclOf(v) } : { amount_excl: v }, '税抜', inv.amount_excl, v)} /></td>
                    <td className="px-1.5 py-1"><Money value={inv.amount_incl} onCommit={v => patch(inv, { amount_incl: v }, '税込', inv.amount_incl, v)} /></td>
                    <td className="px-1.5 py-1"><Dt value={inv.due_date} onCommit={v => patch(inv, { due_date: v }, '入金予定日', inv.due_date ?? '', v ?? '')} /></td>
                    <td className="px-1.5 py-1"><Dt value={inv.received_at} onCommit={v => patch(inv, { received_at: v, ...(v && inv.received_amount == null ? { received_amount: inv.amount_incl } : {}) }, '入金日', inv.received_at ?? '', v ?? '')} /></td>
                    <td className="px-1.5 py-1"><Money value={inv.received_amount ?? 0} blankZero onCommit={v => patch(inv, { received_amount: v || null }, '入金額', inv.received_amount ?? '', v)} /></td>
                    </>)}
                    <td className="px-1.5 py-1">
                      <select value={inv.sales_item_id ?? ''} onChange={e => patch(inv, { sales_item_id: e.target.value || null }, '売上項目', itemTitle(inv.sales_item_id), itemTitle(e.target.value || null))} className={`${inp} w-32`}>
                        <option value="">（指定なし）</option>
                        {salesItems.map(s => <option key={s.id} value={s.id}>{s.title || '（無題）'}</option>)}
                      </select>
                    </td>
                    <td className="px-1.5 py-1"><Txt value={inv.notes} w="w-36" onCommit={v => patch(inv, { notes: v }, 'メモ', inv.notes, v)} /></td>
                    <td className="px-1.5 py-1 whitespace-nowrap">
                      {inv.mf_billing_id ? (<>
                        <button onClick={() => openMf(inv)} className="text-blue-600 hover:underline mr-2">PDF</button>
                        <button onClick={() => unlinkMf(inv)} className="text-slate-400 hover:text-rose-600" title="この案件から外して、取り込み箱に戻します">外す</button>
                      </>) : (<>
                      {inv.file_path
                        ? <button onClick={() => open(inv)} className="text-blue-600 hover:underline mr-2" title={inv.file_name ?? 'PDF'}>PDF</button>
                        : <label className="text-slate-400 hover:text-blue-600 cursor-pointer mr-2">PDF追加<input type="file" accept="application/pdf,.pdf" className="hidden" onChange={e => { attach(inv, e.target.files?.[0]); e.target.value = '' }} /></label>}
                      <button onClick={() => del(inv)} className="text-slate-400 hover:text-rose-600">削除</button>
                      </>)}
                    </td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <div className="text-[13px] font-semibold text-slate-800 mb-2">売上請求を追加</div>
        <div className="flex flex-wrap gap-1.5 items-center">
          <input value={d.invoice_no} onChange={e => setD({ ...d, invoice_no: e.target.value })} placeholder="請求書番号" className={`${inp} w-32`} />
          <input type="date" value={d.invoice_date} onChange={e => setD({ ...d, invoice_date: e.target.value })} className={inp} title="請求日" />
          <input value={d.excl} onChange={e => { const v = e.target.value; setD(cur => ({ ...cur, excl: v, ...(inclTouched ? {} : { incl: toNum(v) > 0 ? String(inclOf(toNum(v))) : '' }) })) }} inputMode="numeric" placeholder="税抜金額" className={`${inp} w-32 text-right`} />
          <input value={d.incl} onChange={e => { setInclTouched(true); setD({ ...d, incl: e.target.value }) }} inputMode="numeric" placeholder="税込金額" className={`${inp} w-32 text-right`} />
          <input type="date" value={d.due_date} onChange={e => setD({ ...d, due_date: e.target.value })} className={inp} title="入金予定日" />
          <select value={d.sales_item_id} onChange={e => setD({ ...d, sales_item_id: e.target.value })} className={`${inp} w-36`}>
            <option value="">売上項目（任意）</option>
            {salesItems.map(s => <option key={s.id} value={s.id}>{s.title || '（無題）'}</option>)}
          </select>
          <input value={d.notes} onChange={e => setD({ ...d, notes: e.target.value })} placeholder="メモ（第1回・着工時など）" className={`${inp} flex-1 min-w-[10rem]`} />
        </div>
        <div className="flex flex-wrap items-center gap-3 mt-2">
          <label className="text-[12.5px] text-slate-600 cursor-pointer">
            請求書のPDF：<span className="underline text-blue-600">{file ? file.name : '選ぶ（任意）'}</span>
            <input type="file" accept="application/pdf,.pdf" className="hidden" onChange={e => { setFile(e.target.files?.[0] ?? null); e.target.value = '' }} />
          </label>
          {file && <button onClick={() => setFile(null)} className="text-[12px] text-slate-400 hover:text-rose-600">取り消す</button>}
          <button disabled={busy} onClick={add} className="ml-auto px-3 py-1.5 rounded-md bg-blue-600 text-white text-[13px] font-medium disabled:opacity-40">{busy ? '保存中…' : '請求を追加'}</button>
        </div>
      </div>
    </div>
  )
}

// 入力して枠の外を押す（またはEnter）と保存される小さな入力欄
function Txt({ value, onCommit, w = 'w-28' }: { value: string; onCommit: (v: string) => void; w?: string }) {
  const [v, setV] = useState(value)
  useEffect(() => setV(value), [value])
  return <input value={v} onChange={e => setV(e.target.value)} onBlur={() => { if (v !== value) onCommit(v) }} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur() }} className={`${inp} ${w}`} />
}
function Dt({ value, onCommit }: { value: string | null; onCommit: (v: string | null) => void }) {
  return <input type="date" value={value ?? ''} onChange={e => onCommit(e.target.value || null)} className={inp} />
}
function Money({ value, onCommit, blankZero }: { value: number; onCommit: (v: number) => void; blankZero?: boolean }) {
  const show = (n: number) => (blankZero && !n ? '' : n.toLocaleString('ja-JP'))
  const [v, setV] = useState(show(value))
  useEffect(() => setV(show(value)), [value])   // eslint-disable-line react-hooks/exhaustive-deps
  return <input value={v} inputMode="numeric" onChange={e => setV(e.target.value)} onBlur={() => { const n = toNum(v); if (n !== value) onCommit(n); else setV(show(value)) }}
    onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) (e.target as HTMLInputElement).blur() }} className={`${inp} w-28 text-right`} />
}
