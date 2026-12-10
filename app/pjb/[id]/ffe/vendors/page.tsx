'use client'

// FFE の購入先別の合計と、請求書との突合。
// ・購入先が空の品目は「購入先未定」にまとめる（ここで購入先を入れられる）
// ・購入先ごとに請求書（番号・日付・税込金額）を入れると、FFEの合計との差額が出る
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import Shell from '../../../components/Shell'
import { supabase } from '@/lib/supabase'
import { logActivity } from '@/lib/pjb/activity'
import { formatYen } from '@/lib/pjb/format'
import { counted, lineIncl, downloadText, toCsv, type FfeItem } from '@/lib/pjb/ffe'
import { groupByVendor, vendorKey, STATE_LABEL, UNDECIDED_KEY, type FfeInvoice, type VendorRow, type VendorState } from '@/lib/pjb/ffeVendors'
import { extractPdfLinesInBrowser } from '@/lib/pjb/pdfText'
import { parseInvoiceText, type ParsedInvoice } from '@/lib/pjb/invoiceParse'
import type { ProjectStatus } from '@/lib/pjb/types'

type ProjectLite = { id: string; name: string; status: ProjectStatus }
type Filter = 'all' | 'undecided' | 'diff' | 'noInvoice'
const BUCKET = 'pjb-files'          // 書類機能と同じ、非公開の保存先
const MAX_PDF_MB = 10

const STATE_TONE: Record<VendorState, string> = {
  undecided: 'bg-rose-50 text-rose-700 border-rose-200',
  noInvoice: 'bg-slate-50 text-slate-500 border-slate-200',
  match: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  over: 'bg-rose-50 text-rose-700 border-rose-200',
  under: 'bg-amber-50 text-amber-800 border-amber-200',
  invoiceOnly: 'bg-amber-50 text-amber-800 border-amber-200',
}
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${formatYen(Math.abs(n))}`

export default function FfeVendorsPage() {
  const { id } = useParams<{ id: string }>()
  const [project, setProject] = useState<ProjectLite | null>(null)
  const [items, setItems] = useState<FfeItem[]>([])
  const [invoices, setInvoices] = useState<FfeInvoice[]>([])
  const [invReady, setInvReady] = useState(true)      // false＝SQLパッチ046がまだ
  const [fileReady, setFileReady] = useState(true)    // false＝SQLパッチ047がまだ（PDFを保存できない）
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [open, setOpen] = useState<Set<string>>(new Set([UNDECIDED_KEY]))

  const load = useCallback(async () => {
    const { data: p } = await supabase.from('pjb_projects').select('id, name, status').eq('id', id).maybeSingle()
    if (!p) { setNotFound(true); setLoading(false); return }
    setProject(p as ProjectLite)
    const r = await supabase.from('pjb_ffe_items').select('*').eq('project_id', id).order('sort_order')
    setItems((r.data || []) as FfeItem[])
    const iv = await supabase.from('pjb_ffe_invoices').select('*').eq('project_id', id).order('created_at')
    if (iv.error) { setInvReady(false); setInvoices([]) } else { setInvReady(true); setInvoices((iv.data || []) as FfeInvoice[]) }
    const fp = await supabase.from('pjb_ffe_invoices').select('file_path').limit(1)
    setFileReady(!fp.error)
    setLoading(false)
  }, [id])
  useEffect(() => { load() }, [load])

  const rows = useMemo(() => groupByVendor(items, invoices), [items, invoices])
  const knownVendors = useMemo(() => rows.filter(r => r.key !== UNDECIDED_KEY && !r.proxy && r.items.length > 0).map(r => r.name), [rows])

  const sum = useMemo(() => {
    const decided = rows.filter(r => r.key !== UNDECIDED_KEY)
    const und = rows.find(r => r.key === UNDECIDED_KEY)
    const withInv = decided.filter(r => r.diff !== null)
    return {
      vendors: decided.filter(r => r.items.length > 0).length,
      total: items.filter(counted).reduce((s, i) => s + lineIncl(i), 0),
      undCount: und?.count ?? 0, undTotal: und?.total.incl ?? 0,
      invTotal: invoices.reduce((s, i) => s + (Number(i.amount_incl) || 0), 0),
      diffTotal: withInv.reduce((s, r) => s + (r.diff as number), 0),
      diffCount: withInv.filter(r => r.diff !== 0).length,
      noInvoice: decided.filter(r => r.state === 'noInvoice').length,
    }
  }, [rows, items, invoices])

  const shown = rows.filter(r => filter === 'all' ? true
    : filter === 'undecided' ? r.state === 'undecided'
    : filter === 'diff' ? (r.state === 'over' || r.state === 'under' || r.state === 'invoiceOnly')
    : r.state === 'noInvoice')

  const toggle = (k: string) => setOpen(prev => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n })

  const setVendor = async (it: FfeItem, vendor: string) => {
    const v = vendor.trim()
    if (v === it.vendor.trim()) return
    const { error } = await supabase.from('pjb_ffe_items').update({ vendor: v, updated_at: new Date().toISOString() }).eq('id', it.id)
    if (error) { alert(`保存できませんでした：${error.message}`); return }
    await logActivity({ projectId: id, action: 'update', entityType: 'ffe', entityLabel: `${it.name || '品目'} 購入先`, before: it.vendor, after: v })
    load()
  }
  const addInvoice = async (vendor: string, f: { no: string; date: string; amount: string; note: string }, file: File | null) => {
    const amount = Number(f.amount.replace(/[,，\s円¥￥]/g, '').normalize('NFKC'))
    if (!isFinite(amount) || f.amount.trim() === '') { alert('請求金額（税込）を数字で入れてください'); return false }
    const no = f.no.trim()
    const dup = no && invoices.some(i => vendorKey(i.vendor) === vendorKey(vendor) && i.invoice_no.trim() === no)
    if (dup && !confirm(`「${vendor}」の請求書番号「${no}」は、すでに登録されています。同じ請求書を二重に入れていませんか？\nそれでも追加しますか？`)) return false
    const invId = crypto.randomUUID()
    const payload: Record<string, unknown> = { id: invId, project_id: id, vendor, invoice_no: no, invoice_date: f.date || null, amount_incl: amount, note: f.note.trim() }
    let path = ''
    if (file) {
      path = `ffe-invoices/${id}/${invId}.pdf`
      const up = await supabase.storage.from(BUCKET).upload(path, file, { contentType: 'application/pdf', upsert: false })
      if (up.error) { alert(`PDFを保存できませんでした：${up.error.message}`); return false }
      payload.file_path = path; payload.file_name = file.name
    }
    const { error } = await supabase.from('pjb_ffe_invoices').insert(payload)
    if (error) {
      if (path) await supabase.storage.from(BUCKET).remove([path])     // 登録できなかったときは、保存したPDFも消す
      alert(`保存できませんでした：${error.message}`); return false
    }
    await logActivity({ projectId: id, action: 'create', entityType: 'ffe_invoice', entityLabel: `${vendor} 請求書${no ? ` ${no}` : ''}`, after: amount })
    load(); return true
  }
  const openInvoiceFile = async (inv: FfeInvoice) => {
    if (!inv.file_path) return
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(inv.file_path, 120)
    if (error || !data) { alert(`PDFを開けませんでした：${error?.message ?? ''}`); return }
    window.open(data.signedUrl, '_blank', 'noopener')
  }
  const delInvoice = async (inv: FfeInvoice) => {
    if (!confirm(`「${inv.vendor}」の請求書${inv.invoice_no ? `（${inv.invoice_no}）` : ''} ${formatYen(inv.amount_incl)} を削除しますか？`)) return
    const { error } = await supabase.from('pjb_ffe_invoices').delete().eq('id', inv.id)
    if (error) { alert(`削除できませんでした：${error.message}`); return }
    if (inv.file_path) await supabase.storage.from(BUCKET).remove([inv.file_path])
    await logActivity({ projectId: id, action: 'delete', entityType: 'ffe_invoice', entityLabel: `${inv.vendor} 請求書${inv.invoice_no ? ` ${inv.invoice_no}` : ''}`, before: inv.amount_incl })
    load()
  }

  const exportCsv = () => {
    const head = ['購入先', '品目数', '合計（税込）', '合計（税別）', '請求書の合計（税込）', '差額（請求−FFE）', '状態']
    const body = rows.map(r => [r.name, r.count, r.total.incl, r.total.excl, r.invoices.length ? r.invoiceTotal : '', r.diff ?? '', STATE_LABEL[r.state]])
    downloadText(`FFE購入先別_${project?.name ?? ''}.csv`, toCsv([head, ...body]))
  }

  if (notFound) return <div className="p-8 text-center text-slate-400 text-[14px]">プロジェクトが見つかりません</div>
  if (loading || !project) return <Shell projectId={id} active="ffe"><p className="text-center text-[14px] text-slate-400 py-10">読み込み中…</p></Shell>

  const chip = (f: Filter, label: string) => (
    <button key={f} onClick={() => setFilter(f)} className={`text-[12.5px] px-2.5 py-1 rounded-full whitespace-nowrap border ${filter === f ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-500 border-slate-200'}`}>{label}</button>
  )
  const kpi = (label: string, value: string, tone = 'text-slate-900', sub?: string) => (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
      <div className="text-[12px] text-slate-500">{label}</div>
      <div className={`text-[17px] font-semibold tabular-nums ${tone}`}>{value}</div>
      {sub && <div className="text-[11.5px] text-slate-400">{sub}</div>}
    </div>
  )

  return (
    <Shell projectId={id} projectName={project.name} projectStatus={project.status} active="ffe">
      <div className="px-4 py-4 lg:px-6">
        <div className="flex items-center gap-3 flex-wrap mb-3">
          <Link href={`/pjb/${id}/ffe`} className="text-[13px] text-blue-700 hover:underline">‹ FFE一覧</Link>
          <h1 className="text-[18px] font-bold text-slate-900">購入先別の合計と請求書の突合</h1>
          <button onClick={exportCsv} className="ml-auto text-[13px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">CSV出力</button>
        </div>
        <p className="text-[12.5px] text-slate-500 mb-3 leading-relaxed">金額は税込です（キャンセルした品目は入れていません）。差額＝請求書の合計 − FFEの合計。プラスは、請求のほうが多いことを表します。</p>

        {!invReady && <div className="mb-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[13px] px-3 py-2">請求書の入力・突合を使うには、<code className="px-1 bg-white rounded">supabase-pj-budget-patch-046.sql</code> を Supabase の SQL Editor で実行してください。</div>}

        <div className="grid grid-cols-2 lg:grid-cols-5 gap-2 mb-4">
          {kpi('FFEの合計', formatYen(sum.total), 'text-slate-900', `購入先 ${sum.vendors}社`)}
          {kpi('購入先未定', `${sum.undCount}件`, sum.undCount > 0 ? 'text-rose-700' : 'text-emerald-700', sum.undCount > 0 ? formatYen(sum.undTotal) : '未定の品目はありません')}
          {kpi('請求書の合計', invReady ? formatYen(sum.invTotal) : '—', 'text-slate-900', invReady ? `${invoices.length}通` : 'パッチ046が未実行')}
          {kpi('差額のある購入先', invReady ? `${sum.diffCount}社` : '—', sum.diffCount > 0 ? 'text-rose-700' : 'text-emerald-700', invReady ? `差額の合計 ${signed(sum.diffTotal)}` : undefined)}
          {kpi('請求書がまだの購入先', invReady ? `${sum.noInvoice}社` : '—', 'text-slate-900', '突合は、請求書を入れてから')}
        </div>

        <div className="flex gap-1.5 overflow-x-auto no-scrollbar mb-3">
          {chip('all', `すべて（${rows.length}）`)}
          {chip('undecided', '購入先未定')}
          {chip('diff', '差額あり')}
          {chip('noInvoice', '請求書なし')}
        </div>

        {shown.length === 0 ? <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-8 text-center text-[13.5px] text-slate-400">該当する購入先はありません</div> : (
          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="min-w-full text-[13px]">
              <thead>
                <tr className="text-slate-500 text-[12px] bg-slate-50">
                  <th className="text-left font-medium px-3 py-2.5">購入先</th>
                  <th className="text-right font-medium px-3 py-2.5">品目</th>
                  <th className="text-right font-medium px-3 py-2.5">FFE合計（税込）</th>
                  <th className="text-right font-medium px-3 py-2.5 hidden md:table-cell">税別</th>
                  <th className="text-right font-medium px-3 py-2.5">請求書（税込）</th>
                  <th className="text-right font-medium px-3 py-2.5">差額</th>
                  <th className="text-left font-medium px-3 py-2.5">状態</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(r => (
                  <Fragment key={r.key}>
                    <tr onClick={() => toggle(r.key)} className={`border-t border-slate-200 cursor-pointer hover:bg-slate-50 ${r.key === UNDECIDED_KEY ? 'bg-rose-50/40' : ''}`}>
                      <td className="px-3 py-2.5 font-medium text-slate-900">
                        <span className="text-slate-400 mr-1.5">{open.has(r.key) ? '▾' : '▸'}</span>{r.name}
                        {r.proxy && <span className="ml-2 text-[11.5px] font-normal px-1.5 py-0.5 rounded border border-indigo-200 bg-indigo-50 text-indigo-700" title="発注者がセカイズの品目を、購入先に関係なくまとめています">代理発注</span>}
                        {r.spellings.length > 1 && <span className="ml-2 text-[11.5px] font-normal text-slate-400" title={`表記：${r.spellings.join('、')}`}>表記ゆれ {r.spellings.length}</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.count}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatYen(r.total.incl)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-slate-400 hidden md:table-cell">{formatYen(r.total.excl)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{r.invoices.length ? formatYen(r.invoiceTotal) : <span className="text-slate-300">—</span>}</td>
                      <td className={`px-3 py-2.5 text-right tabular-nums font-medium ${r.diff === null ? 'text-slate-300' : r.diff === 0 ? 'text-emerald-700' : r.diff > 0 ? 'text-rose-700' : 'text-amber-700'}`}>{r.diff === null ? '—' : r.diff === 0 ? '0' : signed(r.diff)}</td>
                      <td className="px-3 py-2.5"><span className={`text-[12px] px-2 py-0.5 rounded-full border whitespace-nowrap ${STATE_TONE[r.state]}`}>{STATE_LABEL[r.state]}</span></td>
                    </tr>
                    {open.has(r.key) && (
                      <tr className="border-t border-slate-100 bg-slate-50/60">
                        <td colSpan={7} className="px-3 py-3">
                          <VendorDetail row={r} invReady={invReady} fileReady={fileReady} known={knownVendors} onVendor={setVendor} onAdd={addInvoice} onDel={delInvoice} onOpen={openInvoiceFile} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <datalist id="ffe-vendors-known">{knownVendors.map(v => <option key={v} value={v} />)}</datalist>
    </Shell>
  )
}

type InvForm = { no: string; date: string; amount: string; note: string }
const EMPTY_FORM: InvForm = { no: '', date: '', amount: '', note: '' }

function VendorDetail({ row, invReady, fileReady, known: _known, onVendor, onAdd, onDel, onOpen }: {
  row: VendorRow; invReady: boolean; fileReady: boolean; known: string[]
  onVendor: (it: FfeItem, v: string) => void
  onAdd: (vendor: string, f: InvForm, file: File | null) => Promise<boolean>
  onDel: (inv: FfeInvoice) => void
  onOpen: (inv: FfeInvoice) => void
}) {
  const undecided = row.key === UNDECIDED_KEY
  const [f, setF] = useState<InvForm>(EMPTY_FORM)
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [reading, setReading] = useState(false)
  const [parsed, setParsed] = useState<ParsedInvoice | null>(null)
  const [notes, setNotes] = useState<string[]>([])
  const [drag, setDrag] = useState(false)
  const inp = 'px-2 py-1.5 rounded-md border border-slate-300 text-[13px] bg-white'

  const reset = () => { setF(EMPTY_FORM); setFile(null); setParsed(null); setNotes([]) }

  // 入力した金額と、PDFから読み取った金額の差（読み取りが外れたとき・手で直したときに、気づけるように）
  const typed = Number(f.amount.replace(/[,\s¥￥円]/g, ''))
  const readAmt = parsed && parsed.textLength >= 20 ? parsed.amount : null
  const typedDiff = readAmt != null && f.amount.trim() !== '' && isFinite(typed) ? typed - readAmt : null
  // 「合計」が複数あって、どれも税込の合計とは言い切れないとき（レシートが何枚もまとまったPDFなど）は、全部足した金額も候補にする
  const sumAll = parsed && parsed.amountCandidates.length > 1 && !parsed.amountCandidates.some(c => c.strong) ? parsed.amountCandidates.reduce((a, c) => a + c.value, 0) : null
  // 請求書の合計が、FFEの「税別」の合計と一致しているとき＝請求書の金額を、税抜で入れている疑い
  const exclSuspect = row.invoices.length > 0 && row.total.incl !== row.total.excl && Math.abs(row.invoiceTotal - row.total.excl) <= 1

  // PDFを選んだら、文字を読み取って、番号・日付・金額を入力欄に入れる（登録の前に、必ず確認してもらう）
  const pick = async (fl: File | undefined | null) => {
    if (!fl) return
    if (!/pdf$/i.test(fl.name) && fl.type !== 'application/pdf') { setNotes(['PDFのファイルを選んでください']); return }
    if (fl.size > MAX_PDF_MB * 1024 * 1024) { setNotes([`ファイルが大きすぎます（${MAX_PDF_MB}MBまで）`]); return }
    setFile(fl); setParsed(null); setNotes([]); setReading(true)
    try {
      const lines = await extractPdfLinesInBrowser(fl)
      const r = parseInvoiceText(lines)
      setParsed(r)
      const msgs: string[] = []
      if (r.textLength < 20) {
        msgs.push('文字を読み取れませんでした（スキャンした画像のPDFかもしれません）。番号・日付・金額は、手で入れてください。PDFは保存できます。')
      } else {
        setF(cur => ({ ...cur, no: r.invoiceNo ?? cur.no, date: r.date ?? cur.date, amount: r.amount != null ? String(r.amount) : cur.amount }))
        const missing = [r.invoiceNo ? '' : '請求書番号', r.date ? '' : '請求日', r.amount != null ? '' : '金額'].filter(Boolean)
        if (missing.length) msgs.push(`${missing.join('・')}は、見つかりませんでした。手で入れてください。`)
        if (r.date && r.dateGuess) msgs.push('「請求日」の見出しが見つからず、文中の最初の日付を入れました。合っているか確認してください。')
        const squeeze = (t: string) => t.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
        if (!squeeze(lines.join('')).includes(squeeze(row.name))) msgs.push(`PDFの中に「${row.name}」の名前が見つかりませんでした。別の購入先の請求書ではないか確認してください。`)
      }
      setNotes(msgs)
    } catch (e) {
      setNotes([`PDFを読み取れませんでした（${e instanceof Error ? e.message : '不明なエラー'}）。番号・日付・金額は、手で入れてください。`])
    }
    setReading(false)
  }

  return (
    <div className="grid gap-4">
      {row.items.length > 0 && (
        <div className="overflow-x-auto">
          {row.proxy && (
            <div className="mb-2 text-[12.5px] text-slate-700">
              <p className="mb-1.5">発注者が「セカイズ」の品目を、実際の購入先に関係なくまとめています。セカイズから届く請求書と、この合計を突合します。</p>
              <div className="flex flex-wrap gap-1.5">
                {row.breakdown.map(b => <span key={b.vendor} className="px-2 py-0.5 rounded-full border border-slate-200 bg-white text-[12px]">{b.vendor}　{b.count}件　{formatYen(b.incl)}</span>)}
              </div>
            </div>
          )}
          {undecided && <p className="text-[12.5px] text-rose-700 mb-2">購入先が入っていない品目です。右の欄に購入先を入れると、その購入先の合計に移ります（入力すると、すぐ保存されます）。</p>}
          {!undecided && (row.noPriceCount > 0 || row.unselectedCount > 0) && (
            <p className="text-[12.5px] text-amber-800 mb-2">
              {row.unselectedCount > 0 && `未選定の品目が${row.unselectedCount}件`}{row.unselectedCount > 0 && row.noPriceCount > 0 && '、'}{row.noPriceCount > 0 && `単価が未入力（0円）の品目が${row.noPriceCount}件`}あります。合計は、入力が済んだ時点の金額です。
            </p>
          )}
          <table className="min-w-full text-[12.5px] bg-white border border-slate-200 rounded-lg overflow-hidden">
            <thead><tr className="text-slate-500 bg-slate-50 text-[12px]">
              <th className="text-left font-medium px-2 py-1.5">品目</th><th className="text-left font-medium px-2 py-1.5">部屋</th><th className="text-left font-medium px-2 py-1.5">区分</th>
              <th className="text-right font-medium px-2 py-1.5">数量</th><th className="text-right font-medium px-2 py-1.5">単価（税込）</th><th className="text-right font-medium px-2 py-1.5">合計（税込）</th>
              <th className="text-left font-medium px-2 py-1.5">状態</th>{row.proxy && <th className="text-left font-medium px-2 py-1.5">実際の購入先</th>}{undecided && <th className="text-left font-medium px-2 py-1.5">購入先を入れる</th>}
            </tr></thead>
            <tbody>
              {row.items.map(it => (
                <tr key={it.id} className="border-t border-slate-100">
                  <td className="px-2 py-1.5 text-slate-900">{it.name || <span className="text-slate-300">（品名なし）</span>}{it.spec && <span className="text-slate-400">　{it.spec}</span>}</td>
                  <td className="px-2 py-1.5 text-slate-500">{(it.room ?? '').trim() || '—'}</td>
                  <td className="px-2 py-1.5 text-slate-500">{it.category}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{it.qty}</td>
                  <td className={`px-2 py-1.5 text-right tabular-nums ${Number(it.unit_price) > 0 ? '' : 'text-rose-600'}`}>{formatYen(it.unit_price)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{formatYen(lineIncl(it))}</td>
                  <td className="px-2 py-1.5 text-slate-500">{it.status}</td>
                  {row.proxy && <td className="px-2 py-1.5 text-slate-500">{it.vendor.trim() || '—'}</td>}
                  {undecided && (
                    <td className="px-2 py-1">
                      <input list="ffe-vendors-known" placeholder="購入先" defaultValue="" onBlur={e => { if (e.target.value.trim()) onVendor(it, e.target.value) }}
                        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} className={`${inp} w-40`} />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!undecided && (
        <div>
          <div className="text-[13px] font-semibold text-slate-800 mb-1.5">請求書</div>
          {!invReady ? <p className="text-[12.5px] text-slate-500">SQLパッチ046を実行すると、ここに請求書を入れられます。</p> : (
            <>
              {row.invoices.length > 0 && (
                <div className="grid gap-1 mb-2">
                  {row.invoices.map(inv => (
                    <div key={inv.id} className="flex items-center gap-3 text-[12.5px] bg-white border border-slate-200 rounded-md px-2.5 py-1.5">
                      <span className="text-slate-500 w-24 shrink-0">{inv.invoice_date || '日付なし'}</span>
                      <span className="text-slate-700 w-32 shrink-0 truncate">{inv.invoice_no || '番号なし'}</span>
                      <span className="tabular-nums font-medium text-slate-900 w-28 text-right shrink-0">{formatYen(inv.amount_incl)}</span>
                      <span className="text-slate-500 flex-1 truncate">{inv.note}</span>
                      {inv.file_path && <button onClick={() => onOpen(inv)} className="text-blue-600 hover:underline shrink-0" title={inv.file_name ?? 'PDF'}>PDFを開く</button>}
                      <button onClick={() => onDel(inv)} className="text-slate-400 hover:text-rose-600 shrink-0">削除</button>
                    </div>
                  ))}
                </div>
              )}

              {fileReady ? (
                <label
                  onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
                  onDrop={e => { e.preventDefault(); setDrag(false); pick(e.dataTransfer.files?.[0]) }}
                  className={`mb-2 flex items-center gap-3 rounded-lg border border-dashed px-3 py-2.5 text-[13px] cursor-pointer ${drag ? 'border-blue-500 bg-blue-50' : 'border-slate-300 bg-white hover:bg-slate-50'}`}>
                  <input type="file" accept="application/pdf,.pdf" className="hidden" onChange={e => { pick(e.target.files?.[0]); e.target.value = '' }} />
                  <span className="text-slate-700">{reading ? 'PDFを読み取り中…' : file ? `選択中：${file.name}` : '請求書のPDFを選ぶ（またはここにドロップ）'}</span>
                  <span className="text-[12px] text-slate-400">{file ? '別のPDFを選ぶと、読み取りをやり直します' : '番号・日付・金額を読み取って、下の欄に入れます'}</span>
                  {file && !reading && <button type="button" onClick={e => { e.preventDefault(); reset() }} className="ml-auto text-slate-400 hover:text-rose-600">取り消す</button>}
                </label>
              ) : (
                <p className="mb-2 text-[12.5px] text-slate-500">請求書のPDFを保存・読み取りするには、<code className="px-1 bg-white rounded">supabase-pj-budget-patch-047.sql</code> を Supabase の SQL Editor で実行してください。</p>
              )}
              {notes.length > 0 && <div className="mb-2 rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[12.5px] text-amber-900 grid gap-0.5">{notes.map((n, i) => <span key={i}>{n}</span>)}</div>}
              {parsed && parsed.textLength >= 20 && (
                <div className="mb-2 text-[12.5px] text-slate-600">
                  PDFから読み取りました。<b>内容は必ず確認してください。</b>
                  {parsed.amountCandidates.length > 1 && (
                    <span className="ml-2">金額の候補：{parsed.amountCandidates.map(c => (
                      <button key={c.value} type="button" onClick={() => setF(cur => ({ ...cur, amount: String(c.value) }))}
                        className={`ml-1 px-1.5 py-0.5 rounded border text-[12px] ${String(c.value) === f.amount.replace(/[,\s]/g, '') ? 'bg-blue-50 border-blue-300 text-blue-800' : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'}`}
                        title={c.label}>{formatYen(c.value)}</button>
                    ))}
                    {sumAll != null && (
                      <button type="button" onClick={() => setF(cur => ({ ...cur, amount: String(sumAll) }))}
                        className={`ml-1 px-1.5 py-0.5 rounded border text-[12px] ${String(sumAll) === f.amount.replace(/[,\s]/g, '') ? 'bg-blue-50 border-blue-300 text-blue-800' : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'}`}
                        title="見つかった「合計」を、すべて足した金額（レシートが何枚もまとまったPDF向け）">全部足す {formatYen(sumAll)}</button>
                    )}</span>
                  )}
                  {typedDiff !== null && typedDiff !== 0 && (
                    <span className="ml-2 text-amber-800">PDFの読み取り {formatYen(readAmt as number)}、入力 {formatYen(typed)}、差 <b>{signed(typedDiff)}</b>
                      {Math.abs(typed - Math.round((readAmt as number) * 1.1)) <= 1 && '（読み取りの金額×1.1。税抜を税込に直した金額です）'}
                      {Math.abs(typed * 1.1 - (readAmt as number)) <= 1.1 && '（読み取りの金額÷1.1。税込を税抜に直した金額です）'}</span>
                  )}
                  {typedDiff === 0 && <span className="ml-2 text-emerald-700">入力は、PDFの読み取りと同じ金額です</span>}
                </div>
              )}

              <div className="flex flex-wrap gap-1.5 items-center">
                <input value={f.no} onChange={e => setF({ ...f, no: e.target.value })} placeholder="請求書番号" className={`${inp} w-32`} />
                <input type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} className={inp} />
                <input value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} inputMode="numeric" placeholder="請求金額（税込）" className={`${inp} w-36 text-right`} />
                <input value={f.note} onChange={e => setF({ ...f, note: e.target.value })} placeholder="メモ（送料・値引きなど）" className={`${inp} flex-1 min-w-[10rem]`} />
                <button disabled={busy || reading || !f.amount.trim()} onClick={async () => { setBusy(true); const ok = await onAdd(row.name, f, file); setBusy(false); if (ok) reset() }}
                  className="px-3 py-1.5 rounded-md bg-blue-600 text-white text-[13px] font-medium disabled:opacity-40">{busy ? '保存中…' : file ? '請求書を追加（PDFも保存）' : '請求書を追加'}</button>
              </div>
              {exclSuspect && (
                <p className="mt-2 rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[12.5px] text-amber-900">
                  請求書の合計 {formatYen(row.invoiceTotal)} が、FFEの<b>税別</b>の合計 {formatYen(row.total.excl)} と一致しています。請求書の金額が、税抜になっていませんか？ 税込にすると {formatYen(Math.round(row.invoiceTotal * 1.1))} です。
                </p>
              )}
              {row.diff !== null && row.diff !== 0 && (
                <p className="mt-2 text-[12.5px] text-slate-600">請求書の合計 {formatYen(row.invoiceTotal)} − FFEの合計 {formatYen(row.total.incl)} ＝ <b className={row.diff > 0 ? 'text-rose-700' : 'text-amber-700'}>{signed(row.diff)}</b>
                  {row.diff > 0 ? '（請求のほうが多い。単価・数量の違い、送料などを確認してください）' : '（請求のほうが少ない。まだ請求書が届いていない分がないか確認してください）'}</p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
