'use client'

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import Shell from '../../components/Shell'
import { supabase } from '@/lib/supabase'
import { formatYen } from '@/lib/pjb/format'
import { periodName, periodLabelOf, displayPeriodName } from '@/lib/pjb/periods'
import { isCommitEnter } from '../../components/ui'
import {
  FFE_CATEGORIES, FFE_STATUSES, FFE_ORDERERS, FFE_ROOM_COMMON, blankItem, counted, lineIncl, exclOf, sumItems, summarize, warningsFor, investorView,
  internalCsv, investorCsv, downloadText, missingKeys, completeness, guessVendor, MISSING_LABEL, payMonthSummary, payMonthLabel, PAY_MONTH_NONE,
  type FfeItem, type FfeSettings, type InvestorMode, type MissingKey,
} from '@/lib/pjb/ffe'
import { isProxyItem } from '@/lib/pjb/ffeVendors'
import { ImportDialog, CopyDialog, TemplateDialog, ReflectDialog } from './FfeDialogs'
import { toJpegBlob, uploadFfeImage, fetchImageFromUrl } from '@/lib/pjb/ffeImage'
import type { ProjectStatus } from '@/lib/pjb/types'

type ProjectLite = { id: string; name: string; status: ProjectStatus; period_no: number | null; period_label: string | null }
type NewItem = Omit<FfeItem, 'id' | 'project_id' | 'sort_order'>

const STATUS_CLS: Record<string, string> = {
  '未選定': 'bg-slate-100 text-slate-600', '選定済': 'bg-sky-100 text-sky-800', '発注済': 'bg-amber-100 text-amber-800',
  '納品済': 'bg-emerald-100 text-emerald-800', '保留': 'bg-violet-100 text-violet-800', 'キャンセル': 'bg-rose-100 text-rose-700',
}
const INPUT = 'w-full bg-transparent px-1.5 py-1 text-[13px] rounded border border-transparent hover:border-slate-300 focus:border-blue-500 focus:bg-white outline-none'

// ---- 入力セル（入力が終わったとき＝フォーカスが外れたときに保存する）----
function Txt({ value, onCommit, list, placeholder, className = '' }: { value: string; onCommit: (v: string) => void; list?: string; placeholder?: string; className?: string }) {
  return (
    <input
      key={value} defaultValue={value} list={list} placeholder={placeholder}
      onBlur={e => { if (e.target.value !== value) onCommit(e.target.value) }}
      onKeyDown={e => { if (isCommitEnter(e)) (e.target as HTMLInputElement).blur() }}
      className={`${INPUT} ${className}`}
    />
  )
}
function Num({ value, onCommit, money }: { value: number; onCommit: (v: number) => void; money?: boolean }) {
  return (
    <input
      key={value} defaultValue={money ? Number(value).toLocaleString('ja-JP') : String(value)} inputMode="decimal"
      onFocus={e => e.target.select()}
      onBlur={e => {
        const n = Number(e.target.value.replace(/[¥￥,\s]/g, ''))
        if (!isFinite(n)) { e.target.value = money ? Number(value).toLocaleString('ja-JP') : String(value); return }
        if (n !== Number(value)) onCommit(n)
        else e.target.value = money ? n.toLocaleString('ja-JP') : String(n)
      }}
      onKeyDown={e => { if (isCommitEnter(e)) (e.target as HTMLInputElement).blur() }}
      className={`${INPUT} text-right tabular-nums`}
    />
  )
}
function DateCell({ value, onCommit }: { value: string | null; onCommit: (v: string | null) => void }) {
  return <input type="date" key={value ?? ''} defaultValue={value ?? ''} onBlur={e => { if ((e.target.value || null) !== value) onCommit(e.target.value || null) }} className={`${INPUT} text-[12.5px]`} />
}

const COLS_ALL: Array<{ k: string; label: string; w: number }> = [
  { k: 'no', label: 'No', w: 78 }, { k: 'name', label: '商品', w: 320 }, { k: 'room', label: '部屋', w: 116 }, { k: 'maker', label: 'メーカー', w: 116 }, { k: 'model_no', label: '品番', w: 130 }, { k: 'status', label: 'ステータス', w: 104 }, { k: 'orderer', label: '発注者', w: 104 },
  { k: 'qty', label: '数量', w: 66 }, { k: 'unit', label: '単価（税込）', w: 108 }, { k: 'incl', label: '合計（税込）', w: 112 },
  { k: 'spec', label: '規格・カラー', w: 160 }, { k: 'vendor', label: '購入先', w: 156 }, { k: 'note', label: '備考', w: 180 }, { k: 'url', label: 'URL', w: 160 }, { k: 'cat', label: 'URL確認日', w: 132 },
  { k: 'staff', label: '社内発注担当', w: 96 }, { k: 'ordered_at', label: '発注日', w: 132 }, { k: 'want', label: '希望納品日', w: 132 }, { k: 'fixed', label: '確定納品日', w: 132 }, { k: 'adv', label: '先行納品', w: 84 },
  { k: 'done', label: '完了', w: 52 }, { k: 'pay_method', label: '支払い方法', w: 108 }, { k: 'pay_month', label: '支払月', w: 90 },
  { k: 'ship_to', label: '商品発送先', w: 128 }, { k: 'investor', label: '投資家向け', w: 112 }, { k: 'detail', label: '', w: 92 },
]

// 作業の場面ごとに出す列（「すべての列」は全部）
type Preset = 'order' | 'delivery' | 'pay' | 'all'
const PRESETS: Array<{ k: Preset; label: string; keys: string[] | null }> = [
  { k: 'order', label: '発注作業', keys: ['no', 'name', 'room', 'status', 'orderer', 'qty', 'unit', 'incl', 'vendor', 'url', 'detail'] },
  { k: 'delivery', label: '納品管理', keys: ['no', 'name', 'room', 'status', 'qty', 'ordered_at', 'want', 'fixed', 'adv', 'ship_to', 'done', 'detail'] },
  { k: 'pay', label: '支払', keys: ['no', 'name', 'status', 'incl', 'pay_method', 'pay_month', 'done', 'detail'] },
  { k: 'all', label: 'すべての列', keys: null },
]

// 表の表示の大きさ（小・標準・大）。この端末に覚えておく
const SCALES: Array<{ k: 's' | 'm' | 'l'; label: string; zoom: number }> = [
  { k: 's', label: '小', zoom: 0.8 }, { k: 'm', label: '標準', zoom: 1 }, { k: 'l', label: '大', zoom: 1.2 },
]

// 今日の日付（日本時間の端末の日付）。URLを開いた日として記録する
const todayYmd = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const catRank = (c: string) => { const i = (FFE_CATEGORIES as readonly string[]).indexOf(c); return i < 0 ? 99 : i }
const sortItems = (list: FfeItem[]) => [...list].sort((a, b) => catRank(a.category) - catRank(b.category) || a.sort_order - b.sort_order)
const groupByCategory = (list: FfeItem[]) => {
  const out: Array<{ category: string; items: FfeItem[] }> = []
  for (const it of list) {
    const g = out.find(x => x.category === it.category)
    if (g) g.items.push(it); else out.push({ category: it.category, items: [it] })
  }
  return out
}
const isMissingTable = (m: string) => /pjb_ffe_|does not exist|schema cache/i.test(m)

// ---- ステータスを変えたとき、足りない項目をその場で聞く小さな入力画面 ----
function StatusAsk({ item: it, status, keys, patch, onClose }: { item: FfeItem; status: string; keys: MissingKey[]; patch: (p: Partial<FfeItem>) => void; onClose: () => void }) {
  const input = (k: MissingKey) => {
    switch (k) {
      case 'qty': return <Num value={it.qty} onCommit={v => patch({ qty: v })} />
      case 'unit_price': return <Num money value={it.unit_price} onCommit={v => patch({ unit_price: v })} />
      case 'ordered_at': return <DateCell value={it.ordered_at} onCommit={v => patch({ ordered_at: v })} />
      case 'want_date': return <DateCell value={it.want_date} onCommit={v => patch({ want_date: v })} />
      case 'fixed_date': return <DateCell value={it.fixed_date} onCommit={v => patch({ fixed_date: v })} />
      case 'done': return <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={it.done} onChange={e => patch({ done: e.target.checked })} />完了にする</label>
      case 'vendor': return <Txt value={it.vendor} list="ffe-vendors" onCommit={v => patch({ vendor: v })} className={PIN} />
      case 'orderer': return <Txt value={it.orderer} list="ffe-orderers" onCommit={v => patch({ orderer: v.trim() })} className={PIN} />
      case 'pay_method': return <Txt value={it.pay_method} list="ffe-pay" onCommit={v => patch({ pay_method: v })} className={PIN} />
      case 'url': return <Txt value={it.url} onCommit={v => patch({ url: v.trim() })} className={PIN} />
      case 'name': return <Txt value={it.name} onCommit={v => patch({ name: v })} className={PIN} />
      default: return <Txt value={String(it[k] ?? '')} onCommit={v => patch({ [k]: v } as Partial<FfeItem>)} className={PIN} />
    }
  }
  const left = keys.filter(k => missingKeys(it).includes(k)).length
  return (
    <div className="print:hidden fixed inset-0 z-[60] flex items-end sm:items-center justify-center">
      <div className="absolute inset-0 bg-black/30" onClick={onClose} />
      <div className="relative w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl p-5 max-h-[90vh] overflow-y-auto">
        <div className="text-[15px] font-semibold text-slate-900">「{status}」に必要な項目</div>
        <div className="text-[13px] text-slate-500 mb-3 truncate">{it.name || '（商品名なし）'}</div>
        <div className="grid gap-3">
          {keys.map(k => (
            <Field key={k} label={MISSING_LABEL[k]} need={missingKeys(it).includes(k)}>{input(k)}</Field>
          ))}
        </div>
        <div className="flex items-center gap-2 mt-5">
          <div className="text-[12.5px] text-slate-500 mr-auto">{left === 0 ? '✓ すべて記入できました' : `あと${left}つ（あとで入力もできます）`}</div>
          <button onClick={onClose} className="px-4 py-2 rounded-lg bg-emerald-800 text-white text-[14px] font-medium">{left === 0 ? '閉じる' : 'あとで入力する'}</button>
        </div>
      </div>
    </div>
  )
}

// ---- 右に開く詳細パネル（1つの品目のすべての項目を、グループ分けして編集する）----
const PIN = '!border-slate-300 bg-white'

// URLから画像を自動で取れるか（URLがあり、Amazonではない）。Amazonは規約上、自動では取らない
const autoFetchable = (url: string) => /^https?:\/\//.test(url) && !/amazon\.|amzn\.|\/\/a\.co\//i.test(url)

// 商品画像の小さな表示（一覧用）。画像がないときは、線画の印を出す
function Thumb({ url, busy, onClick }: { url?: string; busy: boolean; onClick: () => void }) {  // 画像があれば拡大、なければ詳細を開く
  return (
    <button onClick={onClick} title={url ? '押すと、大きく表示します' : '画像なし（押すと、詳細で貼り付けられます）'}
      className="shrink-0 w-9 h-9 rounded-md border border-slate-200 bg-slate-50 overflow-hidden flex items-center justify-center text-slate-400 hover:border-blue-300">
      {url
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={url} alt="" loading="lazy" className="w-full h-full object-cover" />
        : busy ? <span className="text-[10px]">取得中</span>
        : <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="M21 16l-5-5-8 9" /></svg>}
    </button>
  )
}

// 詳細パネルの画像の欄：大きく表示。⌘V（Ctrl+V）で貼り付け、ドラッグ、ファイル選択、URLから取得ができる
function ImageBox({ url, busy, hasUrl, onFile, onFromUrl, onRemove, onZoom }: {
  url?: string; busy: boolean; hasUrl: boolean; onZoom: () => void
  onFile: (f: Blob) => void; onFromUrl: () => void; onRemove: () => void
}) {
  const [over, setOver] = useState(false)
  const pick = (files: FileList | null) => { const f = files && Array.from(files).find(x => x.type.startsWith('image/')); if (f) onFile(f) }
  return (
    <div
      onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files) }}
      className={`mt-3 rounded-lg border ${over ? 'border-blue-400 bg-blue-50' : url ? 'border-slate-200' : 'border-dashed border-slate-300 bg-slate-50'} p-3`}
    >
      {url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" onClick={onZoom} title="押すと、大きく表示します" className="mx-auto max-h-56 max-w-full object-contain rounded cursor-zoom-in" />
      )}
      {!url && <div className="text-[12.5px] text-slate-500 text-center py-2">{busy ? '画像を取得中…' : <>商品画像をコピーして、<b>⌘V（Ctrl+V）</b>で貼り付け<br />（ドラッグ＆ドロップ、ファイル選択もできます）</>}</div>}
      <div className="flex flex-wrap justify-center gap-1.5 mt-2">
        <label className="text-[12px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer">
          ファイルを選ぶ<input type="file" accept="image/*" className="hidden" onChange={e => { pick(e.target.files); e.target.value = '' }} />
        </label>
        {hasUrl && <button onClick={onFromUrl} disabled={busy} className="text-[12px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40">{busy ? '取得中…' : 'URLから取得'}</button>}
        {url && <button onClick={onRemove} className="text-[12px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-500 hover:text-rose-600">画像を外す</button>}
      </div>
    </div>
  )
}
// 商品画像の拡大表示。外側を押す・Escで閉じる
function ImageZoom({ item, onClose, onOpenDetail }: { item: FfeItem; onClose: () => void; onOpenDetail: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', onKey, true)   // 詳細パネルのEscより先に受ける
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  return (
    <div className="print:hidden fixed inset-0 z-[70] flex flex-col items-center justify-center bg-black/75 p-4" onClick={onClose}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={item.image_url} alt={item.name} onClick={e => e.stopPropagation()} className="max-h-[80vh] max-w-[92vw] object-contain rounded-lg bg-white shadow-2xl" />
      <div className="mt-3 flex items-center gap-3 text-white" onClick={e => e.stopPropagation()}>
        <span className="text-[14px] font-medium max-w-[60vw] truncate">{item.name}{item.spec ? `　${item.spec}` : ''}</span>
        <button onClick={onOpenDetail} className="text-[13px] px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25">詳細を開く</button>
        <button onClick={onClose} className="text-[13px] px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25">閉じる（Esc）</button>
      </div>
    </div>
  )
}

function Field({ label, need, children }: { label: string; need?: boolean; children: React.ReactNode }) {
  return <div><div className={`text-[12px] mb-0.5 ${need ? 'text-rose-600 font-medium' : 'text-slate-500'}`}>{label}{need ? '（未記入）' : ''}</div>{children}</div>
}
function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="mt-5"><div className="text-[12.5px] font-semibold text-slate-700 mb-2 pb-1 border-b border-slate-100">{title}</div><div className="grid grid-cols-2 gap-x-3 gap-y-2.5">{children}</div></div>
}
function DetailPanel({ item: it, warns, hasCheck, hasRoom, hasMaker, hasAdvance, hasImg, imgBusy, cats, position, total, onPrev, onNext, onClose, patch, onMove, onRemove, onStatus, onUrl, onImageFile, onImageFromUrl, onImageZoom }: {
  item: FfeItem; warns?: string[]; hasCheck: boolean; hasRoom: boolean; hasMaker: boolean; hasAdvance: boolean; hasImg: boolean; imgBusy: boolean; cats: string[]; position: number; total: number
  onImageFile: (f: Blob) => void; onImageFromUrl: () => void; onImageZoom: () => void
  onStatus: (s: string) => void; onUrl: (v: string) => void
  onPrev: () => void; onNext: () => void; onClose: () => void; patch: (p: Partial<FfeItem>) => void; onMove: (d: -1 | 1) => void; onRemove: () => void
}) {
  const incl = lineIncl(it)
  const miss = missingKeys(it)
  const m = (k: MissingKey) => miss.includes(k)
  // 画像をコピーして、⌘V（Ctrl+V）で貼り付ける（文字の入力欄に文字を貼るときは、邪魔しない）
  useEffect(() => {
    if (!hasImg) return
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.files ?? []).find(f => f.type.startsWith('image/'))
      if (!file) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && e.clipboardData?.getData('text')) return
      e.preventDefault()
      onImageFile(file)
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [hasImg, onImageFile])
  return (
    <div data-ffe-detail className="print:hidden fixed top-0 right-0 bottom-0 z-50 w-full sm:w-[440px] bg-white border-l border-slate-200 shadow-2xl overflow-y-auto">
      <div className="sticky top-0 z-10 bg-white border-b border-slate-100 px-4 py-3 flex items-center gap-2">
        <button onClick={onPrev} disabled={position <= 0} className="px-2 py-1 rounded border border-slate-200 text-slate-600 disabled:opacity-30" title="前の品目">‹</button>
        <button onClick={onNext} disabled={position < 0 || position >= total - 1} className="px-2 py-1 rounded border border-slate-200 text-slate-600 disabled:opacity-30" title="次の品目">›</button>
        <div className="text-[12px] text-slate-400 mr-auto">{position >= 0 ? `${position + 1} / ${total}` : ''}</div>
        <button onClick={onClose} className="px-2.5 py-1 rounded-lg border border-slate-200 text-[13px] text-slate-600 hover:bg-slate-50">閉じる（Esc）</button>
      </div>
      <div className="px-4 pb-8 pt-3">
        <Txt value={it.name} onCommit={v => patch({ name: v })} placeholder="商品名" className={`${PIN} !text-[16px] !font-semibold`} />
        <div className="flex items-baseline gap-3 mt-2">
          <div className="text-[22px] font-bold tabular-nums text-slate-900">{formatYen(incl)}</div>
          <div className="text-[12.5px] text-slate-500">税込（税別 {formatYen(exclOf(incl))}）</div>
        </div>
        {hasImg && <ImageBox url={it.image_url} busy={imgBusy} hasUrl={/^https?:\/\//.test(it.url)} onFile={onImageFile} onFromUrl={onImageFromUrl} onRemove={() => patch({ image_url: '' })} onZoom={onImageZoom} />}
        {warns && warns.length > 0 && (
          <div className="mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[12.5px] text-amber-900">
            {warns.map((w, i) => <div key={i}>⚠ {w}</div>)}
          </div>
        )}

        {miss.length > 0 && (
          <div className="mt-3 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-[12.5px] text-rose-800">
            「{it.status}」に必要な項目が、あと{miss.length}つ未記入です：{miss.map(k => MISSING_LABEL[k]).join('、')}
          </div>
        )}

        <Group title="基本">
          <Field label="区分">
            <select value={it.category} onChange={e => patch({ category: e.target.value })} className="w-full border border-slate-300 rounded px-2 py-1.5 text-[13px] bg-white">
              {cats.map(c => <option key={c}>{c}</option>)}
            </select>
          </Field>
          <Field label="小見出し"><Txt value={it.section} onCommit={v => patch({ section: v })} className={PIN} /></Field>
          {hasRoom && <Field label="部屋（共通かどうか）"><Txt value={it.room ?? ''} list="ffe-room" onCommit={v => patch({ room: v.trim() })} className={PIN} /></Field>}
          <Field label="ステータス">
            <select value={it.status} onChange={e => onStatus(e.target.value)} className={`w-full text-[13px] rounded px-2 py-1.5 border-0 ${STATUS_CLS[it.status] ?? 'bg-slate-100'}`}>
              {[...FFE_STATUSES, ...(FFE_STATUSES as readonly string[]).includes(it.status) ? [] : [it.status]].map(s => <option key={s}>{s}</option>)}
            </select>
          </Field>
          <Field label="発注者" need={m('orderer')}><Txt value={it.orderer} list="ffe-orderers" onCommit={v => patch({ orderer: v.trim() })} className={PIN} /></Field>
          <Field label="社内発注担当"><Txt value={it.staff} list="ffe-staff" onCommit={v => patch({ staff: v })} className={PIN} /></Field>
          <Field label="購入先" need={m('vendor')}>
            <Txt value={it.vendor} list="ffe-vendors" onCommit={v => patch({ vendor: v })} className={PIN} />
            {isProxyItem(it) && <div className="mt-1 text-[11.5px] text-indigo-700">発注者がセカイズ（代理発注）の品目です。請求書は「セカイズ」としてまとめて突合します。</div>}
          </Field>
          {hasMaker && <Field label="メーカー"><Txt value={it.maker ?? ''} list="ffe-maker" onCommit={v => patch({ maker: v.trim() })} className={PIN} /></Field>}
          {hasMaker && <Field label="品番"><Txt value={it.model_no ?? ''} onCommit={v => patch({ model_no: v.trim() })} className={PIN} /></Field>}
          <Field label="規格・仕様"><Txt value={it.spec} onCommit={v => patch({ spec: v })} className={PIN} /></Field>
          <Field label="カラー"><Txt value={it.color} onCommit={v => patch({ color: v })} className={PIN} /></Field>
          <Field label="入数"><Txt value={it.pack_qty} onCommit={v => patch({ pack_qty: v })} className={PIN} /></Field>
        </Group>

        <div className="mt-3">
          <Field label="URL" need={m('url')}>
            <div className="flex items-center gap-1">
              <Txt value={it.url} onCommit={v => onUrl(v.trim())} className={`${PIN} text-blue-700`} />
              {/^https?:\/\//.test(it.url) && <a href={it.url} target="_blank" rel="noreferrer" onClick={() => { if (hasCheck) patch({ checked_at: todayYmd() }) }} className="px-2 py-1 rounded border border-slate-200 text-blue-600 shrink-0" title="URLを開く（開いた日が「URL確認日」に入ります）">開く ↗</a>}
            </div>
          </Field>
          {hasCheck && <div className="mt-2 w-1/2 pr-1.5"><Field label="URL確認日"><DateCell value={it.checked_at ?? null} onCommit={v => patch({ checked_at: v })} /></Field></div>}
        </div>

        <Group title="金額（税込）">
          <Field label="数量" need={m('qty')}><Num value={it.qty} onCommit={v => patch({ qty: v })} /></Field>
          <Field label="単価（税込）" need={m('unit_price')}><Num money value={it.unit_price} onCommit={v => patch({ unit_price: v })} /></Field>
        </Group>

        <Group title="発注・納品">
          <Field label="発注日" need={m('ordered_at')}><DateCell value={it.ordered_at} onCommit={v => patch({ ordered_at: v })} /></Field>
          <Field label="商品発送先"><Txt value={it.ship_to} list="ffe-ship" onCommit={v => patch({ ship_to: v })} className={PIN} /></Field>
          {hasAdvance && <label className="flex items-center gap-2 text-[13px] col-span-2 text-slate-700"><input type="checkbox" checked={!!it.advance_delivery} onChange={e => patch({ advance_delivery: e.target.checked })} />先行納品（本納品より先に届く）</label>}
          <Field label="希望納品日" need={m('want_date')}><DateCell value={it.want_date} onCommit={v => patch({ want_date: v })} /></Field>
          <Field label="確定納品日" need={m('fixed_date')}><DateCell value={it.fixed_date} onCommit={v => patch({ fixed_date: v })} /></Field>
          <label className={`flex items-center gap-2 text-[13px] col-span-2 mt-1 ${m('done') ? 'text-rose-600 font-medium' : 'text-slate-700'}`}><input type="checkbox" checked={it.done} onChange={e => patch({ done: e.target.checked })} />完了（納品・確認まで済んだ）{m('done') ? '（未記入）' : ''}</label>
        </Group>

        <Group title="支払">
          <Field label="支払い方法" need={m('pay_method')}><Txt value={it.pay_method} list="ffe-pay" onCommit={v => patch({ pay_method: v })} className={PIN} /></Field>
          <Field label="支払月" need={m('pay_month')}><Txt value={it.pay_month} onCommit={v => patch({ pay_month: v })} className={PIN} /></Field>
        </Group>

        <div className="mt-5">
          <div className="text-[12.5px] font-semibold text-slate-700 mb-2 pb-1 border-b border-slate-100">投資家向け</div>
          <select value={it.investor_mode} onChange={e => patch({ investor_mode: e.target.value as InvestorMode })} className="w-full border border-slate-300 rounded px-2 py-1.5 text-[13px] bg-white">
            <option value="show">表示（他の品目の分の上乗せを受ける）</option>
            <option value="hide">見せない（金額は他の品目の単価に上乗せ）</option>
            <option value="fixed">表示するが、金額は変えない</option>
          </select>
        </div>

        <div className="mt-5">
          <div className="text-[12.5px] font-semibold text-slate-700 mb-2 pb-1 border-b border-slate-100">備考（社内メモ。投資家用には出ません）</div>
          <textarea key={it.note} defaultValue={it.note} rows={3} onBlur={e => { if (e.target.value !== it.note) patch({ note: e.target.value }) }} className="w-full border border-slate-300 rounded px-2 py-1.5 text-[13px]" />
        </div>

        <div className="mt-6 flex items-center gap-2">
          <button onClick={() => onMove(-1)} className="px-3 py-1.5 rounded-lg border border-slate-200 text-[13px] text-slate-600 hover:bg-slate-50">↑ 上へ</button>
          <button onClick={() => onMove(1)} className="px-3 py-1.5 rounded-lg border border-slate-200 text-[13px] text-slate-600 hover:bg-slate-50">↓ 下へ</button>
          <button onClick={onRemove} className="ml-auto px-3 py-1.5 rounded-lg border border-rose-200 text-[13px] text-rose-600 hover:bg-rose-50">この品目を削除</button>
        </div>
      </div>
    </div>
  )
}

export default function FfePage() {
  const { id } = useParams<{ id: string }>()
  const [project, setProject] = useState<ProjectLite | null>(null)
  const [items, setItems] = useState<FfeItem[]>([])
  const [settings, setSettings] = useState<FfeSettings>({ project_id: id, delivery_date: null, fix_deadline: null, notes: '' })
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [needPatch, setNeedPatch] = useState(false)
  const [view, setView] = useState<'internal' | 'investor' | 'advance'>('internal')
  const [cat, setCat] = useState('all')
  const [orderer, setOrderer] = useState('all')
  const [roomF, setRoomF] = useState('all')    // all＝すべて、__none＝未設定
  const [statusF, setStatusF] = useState('all')
  const [q, setQ] = useState('')
  const [warnOnly, setWarnOnly] = useState(false)
  const [payF, setPayF] = useState('all')                      // 支払月での絞り込み（all＝すべて）
  const [sel, setSel] = useState<string[]>([])                 // 選んだ品目（まとめて削除などに使う）
  const [scale, setScaleState] = useState<'s' | 'm' | 'l'>('m')
  const setScale = (k: 's' | 'm' | 'l') => { setScaleState(k); try { localStorage.setItem('pjb-ffe-scale', k) } catch { /* 保存できなくても動く */ } }
  useEffect(() => { try { const v = localStorage.getItem('pjb-ffe-scale'); if (v === 's' || v === 'm' || v === 'l') setScaleState(v) } catch { /* 読めなくても動く */ } }, [])
  const [hideDone, setHideDone] = useState(false)
  const [missOnly, setMissOnly] = useState(false)
  const [ask, setAsk] = useState<{ id: string; status: string; keys: MissingKey[] } | null>(null)
  const [preset, setPresetState] = useState<Preset>('order')
  const [openId, setOpenId] = useState<string | null>(null)
  const [imgBusy, setImgBusy] = useState<string[]>([])        // 画像を取得・保存中の品目
  const [zoomId, setZoomId] = useState<string | null>(null)   // 拡大表示している品目
  const [imgReport, setImgReport] = useState<Array<{ name: string; reason: string }>>([])   // まとめて取得で取れなかった品目
  const [bulkImg, setBulkImg] = useState<string>('')          // まとめて取得の進み具合（空＝していない）
  const [collapsed, setCollapsed] = useState<string[]>([])
  const setPreset = (p: Preset) => { setPresetState(p); try { localStorage.setItem('pjb-ffe-preset', p) } catch { /* 保存できなくても動く */ } }
  useEffect(() => { try { const v = localStorage.getItem('pjb-ffe-preset'); if (v === 'order' || v === 'delivery' || v === 'pay' || v === 'all') setPresetState(v) } catch { /* 読めなくても動く */ } }, [])
  useEffect(() => {
    if (!openId) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenId(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openId])
  const [dialog, setDialog] = useState<'import' | 'copy' | 'template' | 'reflect' | null>(null)
  const [trash, setTrash] = useState<FfeItem[] | null>(null)   // 直前に削除した品目（10秒間は元に戻せる）
  // 詳細パネルの外側を押したら閉じる（別の画面が前に出ているときは閉じない）
  const overlayOpen = !!zoomId || !!ask || !!dialog || !!trash
  useEffect(() => {
    if (!openId || overlayOpen) return
    let downInside = false
    const inPanel = (t: EventTarget | null) => t instanceof Element && !!t.closest('[data-ffe-detail]')
    const onDown = (e: MouseEvent) => { downInside = inPanel(e.target) }
    // 入力欄の確定（フォーカスが外れたとき）を先に済ませるため、押した直後ではなく、クリック完了時に閉じる
    const onClick = (e: MouseEvent) => {
      if (downInside || inPanel(e.target)) return
      if (e.target instanceof Element && !e.target.isConnected) return
      setOpenId(null)
    }
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('click', onClick, true)
    return () => { window.removeEventListener('mousedown', onDown, true); window.removeEventListener('click', onClick, true) }
  }, [openId, overlayOpen])
  const [msg, setMsg] = useState('')

  const say = useCallback((m: string) => { setMsg(m); setTimeout(() => setMsg(cur => (cur === m ? '' : cur)), 5000) }, [])

  const load = useCallback(async () => {
    const { data: p } = await supabase.from('pjb_projects').select('id, name, status, period_no, period_label').eq('id', id).maybeSingle()
    if (!p) { setNotFound(true); setLoading(false); return }
    setProject(p as ProjectLite)
    const r = await supabase.from('pjb_ffe_items').select('*').eq('project_id', id).order('sort_order')
    if (r.error) { if (isMissingTable(r.error.message)) setNeedPatch(true); else alert(`読み込みに失敗しました：${r.error.message}`); setLoading(false); return }
    setItems((r.data || []) as FfeItem[])
    const s = await supabase.from('pjb_ffe_settings').select('*').eq('project_id', id).maybeSingle()
    if (s.data) setSettings(s.data as FfeSettings)
    setLoading(false)
  }, [id])
  useEffect(() => { load() }, [load])

  const ordered = useMemo(() => sortItems(items), [items])
  const numberOf = useMemo(() => new Map(ordered.map((it, i) => [it.id, i + 1])), [ordered])
  const warnings = useMemo(() => warningsFor(items), [items])
  const summary = useMemo(() => summarize(items), [items])
  const iv = useMemo(() => investorView(ordered), [ordered])

  const lists = useMemo(() => {
    const uniq = (f: (i: FfeItem) => string) => Array.from(new Set(items.map(f).map(s => s.trim()).filter(Boolean)))
    return {
      orderers: Array.from(new Set([...FFE_ORDERERS, ...uniq(i => i.orderer)])),
      vendors: uniq(i => i.vendor), staff: uniq(i => i.staff), pay: uniq(i => i.pay_method), ship: uniq(i => i.ship_to),
      makers: uniq(i => i.maker ?? ''),
      rooms: Array.from(new Set([FFE_ROOM_COMMON, ...uniq(i => i.room ?? '')])),
    }
  }, [items])

  const filtered = useMemo(() => ordered.filter(it => {
    if (cat !== 'all' && it.category !== cat) return false
    if (orderer !== 'all' && it.orderer !== orderer) return false
    if (statusF !== 'all' && it.status !== statusF) return false
    if (roomF === '__none' ? !!(it.room ?? '').trim() : roomF !== 'all' && (it.room ?? '').trim() !== roomF) return false
    if (payF !== 'all' && payMonthLabel(it) !== payF) return false
    if (warnOnly && !warnings.has(it.id)) return false
    if (missOnly && missingKeys(it).length === 0) return false
    if (hideDone && (it.done || it.status === '納品済' || it.status === 'キャンセル')) return false
    if (q.trim()) {
      const hay = `${it.name} ${it.spec} ${it.vendor} ${it.note} ${it.section}`.toLowerCase()
      if (!hay.includes(q.trim().toLowerCase())) return false
    }
    return true
  }), [ordered, cat, orderer, roomF, statusF, payF, warnOnly, hideDone, missOnly, q, warnings])

  // ---- 保存系 ----
  const patch = async (itemId: string, p: Partial<FfeItem>) => {
    setItems(prev => prev.map(i => i.id === itemId ? { ...i, ...p } : i))
    const { error } = await supabase.from('pjb_ffe_items').update({ ...p, updated_at: new Date().toISOString() }).eq('id', itemId)
    if (error) { alert(`保存に失敗しました：${error.message}`); load() }
  }

  // ステータスを変える：発注日・完了を自動で入れ、まだ足りない項目があれば、その場で聞く
  const changeStatus = (it: FfeItem, status: string) => {
    if (status === it.status) return
    const p: Partial<FfeItem> = { status }
    if (status === '発注済' && !it.ordered_at) p.ordered_at = todayYmd()
    if (status === '納品済' && !it.done) p.done = true
    patch(it.id, p)
    const keys = missingKeys({ ...it, ...p })
    if (keys.length > 0 && (status === '選定済' || status === '発注済' || status === '納品済')) setAsk({ id: it.id, status, keys })
  }
  // URLを入れたとき、購入先が空なら、URLのドメインから推測して入れる
  const commitUrl = (it: FfeItem, url: string) => {
    const p: Partial<FfeItem> = { url }
    if (!it.vendor.trim() && url) {
      const v = guessVendor(url, Array.from(new Set(items.map(i => i.vendor.trim()).filter(Boolean))))
      if (v) { p.vendor = v; say(`購入先を「${v}」と入れました（違う場合は直してください）`) }
    }
    patch(it.id, p)
    // 画像がまだなければ、URLのページから自動で取る
    if (hasImg && !it.image_url && /^https?:\/\//.test(url)) fetchImage({ ...it, url })
  }

  // ---- 商品画像 ----
  const hasImg = items.length === 0 || 'image_url' in items[0]
  const hasRoom = items.length === 0 || 'room' in items[0]
  const hasMaker = items.length === 0 || 'maker' in items[0]
  const hasAdvance = items.length === 0 || 'advance_delivery' in items[0]
  const withBusy = async <T,>(itemId: string, fn: () => Promise<T>): Promise<T> => {
    setImgBusy(b => [...b, itemId])
    try { return await fn() } finally { setImgBusy(b => b.filter(x => x !== itemId)) }
  }
  // URLのページから画像を取る。quiet のときは、メッセージを出さない（まとめて取得用）
  const fetchImage = async (it: FfeItem, quiet = false): Promise<{ state: 'ok' | 'amazon' | 'fail'; reason: string }> => {
    const r = await withBusy(it.id, () => fetchImageFromUrl(it.url, id, it.id))
    if (r.url) { await patch(it.id, { image_url: r.url }); if (!quiet) say('画像を取得しました'); return { state: 'ok', reason: '' } }
    if (!quiet) say(r.error || '画像を取得できませんでした')
    return { state: r.amazon ? 'amazon' : 'fail', reason: r.error || '画像を取得できませんでした' }
  }
  // コピーして貼り付けた画像・選んだファイルを保存する
  const putImage = async (it: FfeItem, file: Blob) => {
    const r = await withBusy(it.id, async () => {
      try { return await uploadFfeImage(id, it.id, await toJpegBlob(file)) } catch (e) { return { error: e instanceof Error ? e.message : '画像を保存できませんでした' } }
    })
    if (r.url) { await patch(it.id, { image_url: r.url }); say('画像を入れました') } else say(r.error || '画像を保存できませんでした')
  }
  // 画像のない品目の画像を、URLからまとめて取る（Amazonなど取れないものは飛ばす）
  const fetchAllImages = async () => {
    const todo = items.filter(i => !i.image_url && autoFetchable(i.url))
    if (todo.length === 0) return
    let ok = 0
    const failed: Array<{ name: string; reason: string }> = []
    setImgReport([])
    for (let k = 0; k < todo.length; k++) {
      setBulkImg(`画像を取得中… ${k + 1} / ${todo.length}`)
      const r = await fetchImage(todo[k], true)
      if (r.state === 'ok') ok++
      else failed.push({ name: `${todo[k].name || '（商品名なし）'}${todo[k].spec ? `（${todo[k].spec}）` : ''}`, reason: r.reason })
    }
    setBulkImg('')
    setImgReport(failed)
    say(`${ok}件の画像を取得しました。${failed.length > 0 ? `${failed.length}件は取れませんでした（下に理由を出しています）。` : ''}`)
  }

  const nextSort = () => items.reduce((m, i) => Math.max(m, i.sort_order), 0) + 1

  const addItem = async (category: string, section: string) => {
    const lastInCat = [...ordered].reverse().find(i => i.category === category)
    const row = blankItem(id, category, section, nextSort(), orderer !== 'all' ? orderer : (lastInCat?.orderer.trim() || 'BNS'))
    // 同じ区分の末尾に入れる（小見出しの途中ではなく、その小見出しの最後に）
    const sameCat = items.filter(i => i.category === category)
    const lastOfSection = [...sameCat].reverse().find(i => i.section === section)
    if (lastOfSection) {
      // 後ろの行を1つずつ後ろへずらして、場所をあける
      const after = items.filter(i => i.sort_order > lastOfSection.sort_order)
      row.sort_order = lastOfSection.sort_order + 1
      if (after.length) {
        await Promise.all(after.map(i => supabase.from('pjb_ffe_items').update({ sort_order: i.sort_order + 1 }).eq('id', i.id)))
        setItems(prev => prev.map(i => i.sort_order > lastOfSection.sort_order ? { ...i, sort_order: i.sort_order + 1 } : i))
      }
    }
    const { data, error } = await supabase.from('pjb_ffe_items').insert(row).select().single()
    if (error) { alert(`追加に失敗しました：${error.message}`); return }
    setItems(prev => [...prev, data as FfeItem])
  }

  const addSection = async (category: string) => {
    const name = prompt('小見出しの名前（例：テーブル&チェア）')?.trim()
    if (!name) return
    await addItem(category, name)
  }

  const renameSection = async (category: string, from: string, to: string) => {
    const next = to.trim()
    if (next === from) return
    setItems(prev => prev.map(i => i.category === category && i.section === from ? { ...i, section: next } : i))
    const { error } = await supabase.from('pjb_ffe_items').update({ section: next }).eq('project_id', id).eq('category', category).eq('section', from)
    if (error) { alert(`保存に失敗しました：${error.message}`); load() }
  }

  const removeItem = async (it: FfeItem): Promise<boolean> => {
    if (!confirm(`「${it.name || '（商品名なし）'}」を削除しますか？`)) return false
    setItems(prev => prev.filter(i => i.id !== it.id))
    const { error } = await supabase.from('pjb_ffe_items').delete().eq('id', it.id)
    if (error) { alert(`削除に失敗しました：${error.message}`); load(); return false }
    setSel(prev => prev.filter(x => x !== it.id))
    setTrash([it])
    setTimeout(() => setTrash(cur => (cur && cur.length === 1 && cur[0].id === it.id ? null : cur)), 10000)
    return true
  }
  // 選んだ品目をまとめて削除する（10秒間は「元に戻す」で戻せる）
  const removeMany = async (ids: string[]) => {
    const list = items.filter(i => ids.includes(i.id))
    if (list.length === 0) return
    if (!confirm(`選んだ ${list.length}件の品目を削除しますか？\n（削除後10秒間は「元に戻す」で戻せます）`)) return
    setItems(prev => prev.filter(i => !ids.includes(i.id)))
    setSel([])
    let error: { message: string } | null = null
    for (let k = 0; k < list.length && !error; k += 100) {   // 100件ずつ（一度に多いと、リクエストが長くなりすぎる）
      error = (await supabase.from('pjb_ffe_items').delete().in('id', list.slice(k, k + 100).map(i => i.id))).error
    }
    if (error) { alert(`削除に失敗しました：${error.message}`); load(); return }
    if (openId && ids.includes(openId)) setOpenId(null)
    setTrash(list)
    setTimeout(() => setTrash(cur => (cur === list ? null : cur)), 10000)
  }
  // 選んだ品目の「先行納品」を、まとめて付ける・外す
  const setAdvanceMany = async (ids: string[], on: boolean) => {
    if (ids.length === 0) return
    setItems(prev => prev.map(i => ids.includes(i.id) ? { ...i, advance_delivery: on } : i))
    let error: { message: string } | null = null
    for (let k = 0; k < ids.length && !error; k += 100) {
      error = (await supabase.from('pjb_ffe_items').update({ advance_delivery: on, updated_at: new Date().toISOString() }).in('id', ids.slice(k, k + 100))).error
    }
    if (error) { alert(`保存に失敗しました：${error.message}`); load(); return }
    say(on ? `${ids.length}件を「先行納品」にしました` : `${ids.length}件を「先行納品」から外しました`)
  }
  const undoRemove = async () => {
    if (!trash) return
    const { error } = await supabase.from('pjb_ffe_items').insert(trash)
    if (error) { alert(`元に戻せませんでした：${error.message}`); return }
    setItems(prev => [...prev, ...trash])
    setTrash(null)
  }

  const move = async (it: FfeItem, dir: -1 | 1) => {
    const same = ordered.filter(i => i.category === it.category)
    const k = same.findIndex(i => i.id === it.id)
    const other = same[k + dir]
    if (!other) return
    setItems(prev => prev.map(i => i.id === it.id ? { ...i, sort_order: other.sort_order } : i.id === other.id ? { ...i, sort_order: it.sort_order } : i))
    const r = await Promise.all([
      supabase.from('pjb_ffe_items').update({ sort_order: other.sort_order }).eq('id', it.id),
      supabase.from('pjb_ffe_items').update({ sort_order: it.sort_order }).eq('id', other.id),
    ])
    if (r.some(x => x.error)) { alert('並べ替えの保存に失敗しました'); load() }
  }

  // 取り込み・コピー共通：末尾に追加する
  const bulkInsert = async (list: NewItem[], replaceAll = false): Promise<string | null> => {
    if (replaceAll) {
      if (!confirm(`この案件の品目 ${items.length}件を、すべて削除してから取り込みます。よろしいですか？\n（削除したものは元に戻せません）`)) return '取り込みをやめました'
      const { error } = await supabase.from('pjb_ffe_items').delete().eq('project_id', id)
      if (error) return `削除に失敗しました：${error.message}`
      setItems([])
    }
    let sort = replaceAll ? 1 : nextSort()
    const rows = list.map(it => ({ ...it, project_id: id, sort_order: sort++ }))
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await supabase.from('pjb_ffe_items').insert(rows.slice(i, i + 200))
      if (error) { await load(); return `追加に失敗しました：${error.message}（途中まで追加されている場合があります）` }
    }
    await load()
    say(`${rows.length}品目を追加しました`)
    return null
  }

  const saveSettings = async (p: Partial<FfeSettings>) => {
    const next = { ...settings, ...p }
    setSettings(next)
    const { error } = await supabase.from('pjb_ffe_settings').upsert({ ...next, project_id: id, updated_at: new Date().toISOString() }, { onConflict: 'project_id' })
    if (error) alert(`保存に失敗しました：${error.message}`)
  }

  const exportCsv = () => {
    const nm = project ? displayPeriodName(project) : 'FFE'
    if (view !== 'investor') downloadText(`FFE発注リスト_${nm}_社内用.csv`, internalCsv(ordered))
    else downloadText(`FFE発注リスト_${nm}_投資家用.csv`, investorCsv(ordered, iv))
  }

  if (notFound) return <div className="p-8 text-center text-slate-400 text-[14px]">プロジェクトが見つかりません</div>
  if (loading || !project) return <Shell projectId={id} active="ffe" wide><p className="text-center text-[14px] text-slate-400 py-10">読み込み中…</p></Shell>
  const projName = displayPeriodName(project)
  // URL確認日の列は、SQLパッチ029が済んでいるときだけ出す
  const hasCheck = items.length === 0 || 'checked_at' in items[0]
  const missingImages = items.filter(i => !i.image_url && autoFetchable(i.url)).length   // 自動で取れる（Amazon以外でURLがある）画像なしの品目
  const presetKeys = PRESETS.find(p => p.k === preset)?.keys ?? COLS_ALL.map(c => c.k)
  const COLS = COLS_ALL.filter(c => presetKeys.includes(c.k) && (hasCheck || c.k !== 'cat') && (hasRoom || c.k !== 'room') && (hasMaker || (c.k !== 'maker' && c.k !== 'model_no')) && (hasAdvance || c.k !== 'adv'))

  if (needPatch) {
    return (
      <Shell projectId={id} projectName={project.name} projectStatus={project.status} active="ffe" wide>
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-[14px] text-amber-900 leading-relaxed">
          <div className="font-semibold mb-1">先に、データベースの準備（SQLパッチ028）が必要です</div>
          Supabase の SQL Editor で、<code className="px-1 bg-white rounded">supabase-pj-budget-patch-028.sql</code> の内容を実行してから、この画面を再読み込みしてください。
        </div>
      </Shell>
    )
  }

  const catCounts = (c: string) => items.filter(i => i.category === c).length
  const cats = Array.from(new Set([...FFE_CATEGORIES, ...items.map(i => i.category)]))
  const warnCount = warnings.size
  const comp = completeness(items)
  const selIds = sel.filter(x => items.some(i => i.id === x))
  const paySum = payMonthSummary(items)
  const proxyItems = items.filter(i => counted(i) && isProxyItem(i))
  const proxyTotal = sumItems(proxyItems)
  const iMap = new Map(iv.lines.map(l => [l.id, l]))
  const openItem = openId ? items.find(i => i.id === openId) ?? null : null

  // ---- 表（社内用）：場面ごとに出す列を切り替え、詳細は右のパネルで編集 ----
  const renderCell = (k: string, it: FfeItem, bg: string, warn: string[] | undefined) => {
    const base = `${bg} border-b border-slate-100`
    const sub = [it.spec, it.color, preset !== 'all' ? it.note : ''].filter(Boolean).join(' ・ ')
    switch (k) {
      case 'no':
        return (
          <td key={k} title={warn?.join('\n')} className={`sticky left-0 z-[1] ${base} px-1 text-[12px] ${warn ? 'text-amber-600 font-bold' : 'text-slate-400'}`}>
            <div className="flex items-center justify-center gap-1">
              <input type="checkbox" checked={sel.includes(it.id)} onChange={e => setSel(prev => e.target.checked ? [...prev, it.id] : prev.filter(x => x !== it.id))} aria-label="この品目を選ぶ" className="shrink-0" />
              <span onClick={() => setOpenId(it.id)} className="cursor-pointer min-w-[26px] text-center">{warn ? '⚠' : ''}{numberOf.get(it.id)}</span>
            </div>
          </td>
        )
      case 'name':
        return (
          <td key={k} className={`sticky left-[78px] z-[1] ${base} border-r border-r-slate-100`}>
            <div className="flex items-center gap-1.5 pl-1.5">
            {hasImg && <Thumb url={it.image_url} busy={imgBusy.includes(it.id)} onClick={() => it.image_url ? setZoomId(it.id) : setOpenId(it.id)} />}
            <div className="min-w-0 flex-1">
            <Txt value={it.name} onCommit={v => patch(it.id, { name: v })} placeholder="商品名" className={`font-medium ${it.status === 'キャンセル' ? 'line-through' : ''}`} />
            {(preset !== 'all' && sub) || it.investor_mode !== 'show' || missingKeys(it).length > 0 ? (
              <div className="px-2 -mt-0.5 pb-1 text-[11.5px] text-slate-400 truncate">
                {missingKeys(it).length > 0 && (
                  <button onClick={() => setOpenId(it.id)} className="mr-1.5 px-1.5 rounded bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100" title="押すと、未記入の項目が開きます">
                    あと{missingKeys(it).length}つ：{missingKeys(it).map(k => MISSING_LABEL[k]).join('・')}
                  </button>
                )}
                {it.investor_mode === 'hide' && <span className="mr-1.5 px-1.5 rounded bg-slate-800 text-white">投資家には非表示</span>}
                {it.investor_mode === 'fixed' && <span className="mr-1.5 px-1.5 rounded bg-violet-100 text-violet-800">投資家向け：金額固定</span>}
                {preset !== 'all' ? sub : ''}
              </div>
            ) : null}
            </div>
            </div>
          </td>
        )
      case 'status':
        return (
          <td key={k} className={`${base} px-1`}>
            <select value={it.status} onChange={e => changeStatus(it, e.target.value)} className={`w-full text-[12px] rounded-full px-2 py-1 border-0 ${STATUS_CLS[it.status] ?? 'bg-slate-100 text-slate-700'}`}>
              {[...FFE_STATUSES, ...(FFE_STATUSES as readonly string[]).includes(it.status) ? [] : [it.status]].map(s => <option key={s}>{s}</option>)}
            </select>
          </td>
        )
      case 'orderer': return <td key={k} className={base}><Txt value={it.orderer} list="ffe-orderers" onCommit={v => patch(it.id, { orderer: v.trim() })} /></td>
      case 'qty': return <td key={k} className={`${base} ${Number(it.qty) <= 0 && Number(it.unit_price) > 0 ? '!bg-rose-50' : ''}`}><Num value={it.qty} onCommit={v => patch(it.id, { qty: v })} /></td>
      case 'unit': return <td key={k} className={base}><Num money value={it.unit_price} onCommit={v => patch(it.id, { unit_price: v })} /></td>
      case 'incl': return <td key={k} className={`${base} px-2 text-right tabular-nums font-semibold ${it.status === 'キャンセル' ? 'line-through' : ''}`} title={`税別 ${formatYen(exclOf(lineIncl(it)))}`}>{formatYen(lineIncl(it))}</td>
      case 'spec': return <td key={k} className={base}><Txt value={it.spec} onCommit={v => patch(it.id, { spec: v })} /></td>
      case 'vendor': return (
        <td key={k} className={base}>
          <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1"><Txt value={it.vendor} list="ffe-vendors" onCommit={v => patch(it.id, { vendor: v })} /></div>
            {isProxyItem(it) && <span className="shrink-0 text-[10.5px] leading-none px-1 py-0.5 rounded border border-indigo-200 bg-indigo-50 text-indigo-700" title="発注者がセカイズ（代理発注）。請求書はセカイズからまとめて届きます">セカイズ</span>}
          </div>
        </td>
      )
      case 'note': return <td key={k} className={base}><Txt value={it.note} onCommit={v => patch(it.id, { note: v })} /></td>
      case 'url':
        return (
          <td key={k} className={base}>
            <div className="flex items-center">
              <Txt value={it.url} onCommit={v => commitUrl(it, v.trim())} className="text-blue-700" />
              {/^https?:\/\//.test(it.url) && <a href={it.url} target="_blank" rel="noreferrer" onClick={() => { if (hasCheck) patch(it.id, { checked_at: todayYmd() }) }} className="px-1 text-blue-600 shrink-0" title="URLを開く（開いた日が「URL確認日」に入ります）">↗</a>}
            </div>
          </td>
        )
      case 'cat': return <td key={k} className={base}><DateCell value={it.checked_at ?? null} onCommit={v => patch(it.id, { checked_at: v })} /></td>
      case 'staff': return <td key={k} className={base}><Txt value={it.staff} list="ffe-staff" onCommit={v => patch(it.id, { staff: v })} /></td>
      case 'ordered_at': return <td key={k} className={base}><DateCell value={it.ordered_at} onCommit={v => patch(it.id, { ordered_at: v })} /></td>
      case 'want': return <td key={k} className={base}><DateCell value={it.want_date} onCommit={v => patch(it.id, { want_date: v })} /></td>
      case 'fixed': return <td key={k} className={base}><DateCell value={it.fixed_date} onCommit={v => patch(it.id, { fixed_date: v })} /></td>
      case 'adv': return <td key={k} className={`${base} text-center`}><input type="checkbox" checked={!!it.advance_delivery} onChange={e => patch(it.id, { advance_delivery: e.target.checked })} aria-label="先行納品" /></td>
      case 'done': return <td key={k} className={`${base} text-center`}><input type="checkbox" checked={it.done} onChange={e => patch(it.id, { done: e.target.checked })} /></td>
      case 'pay_method': return <td key={k} className={base}><Txt value={it.pay_method} list="ffe-pay" onCommit={v => patch(it.id, { pay_method: v })} /></td>
      case 'pay_month': return <td key={k} className={base}><Txt value={it.pay_month} onCommit={v => patch(it.id, { pay_month: v })} /></td>
      case 'room': return <td key={k} className={base}><Txt value={it.room ?? ''} list="ffe-room" onCommit={v => patch(it.id, { room: v.trim() })} /></td>
      case 'maker': return <td key={k} className={base}><Txt value={it.maker ?? ''} list="ffe-maker" onCommit={v => patch(it.id, { maker: v.trim() })} /></td>
      case 'model_no': return <td key={k} className={base}><Txt value={it.model_no ?? ''} onCommit={v => patch(it.id, { model_no: v.trim() })} /></td>
      case 'ship_to': return <td key={k} className={base}><Txt value={it.ship_to} list="ffe-ship" onCommit={v => patch(it.id, { ship_to: v })} /></td>
      case 'investor':
        return (
          <td key={k} className={`${base} px-1`}>
            <select value={it.investor_mode} onChange={e => patch(it.id, { investor_mode: e.target.value as InvestorMode })}
              title="見せない＝投資家用では表示せず、その金額を他の品目の単価に上乗せします。固定＝表示するが、上乗せは受けません"
              className={`w-full text-[12px] rounded px-1.5 py-1 border ${it.investor_mode === 'hide' ? 'bg-slate-800 text-white border-slate-800' : it.investor_mode === 'fixed' ? 'bg-violet-50 border-violet-200' : 'border-slate-200 bg-white'}`}>
              <option value="show">表示</option><option value="hide">見せない</option><option value="fixed">固定</option>
            </select>
          </td>
        )
      case 'detail':
        return <td key={k} className={`${base} text-center`}><button onClick={() => setOpenId(it.id)} className="text-[12px] px-2.5 py-1 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 whitespace-nowrap">詳細 ›</button></td>
      default: return <td key={k} className={base} />
    }
  }

  const renderInternal = () => {
    const groups = groupByCategory(filtered)
    const zoom = SCALES.find(x => x.k === scale)?.zoom ?? 1
    return (
      <>
      {selIds.length > 0 && (
        <div className="sticky top-0 z-[5] mb-2 flex flex-wrap items-center gap-2 rounded-lg bg-slate-800 text-white text-[13px] px-3 py-2">
          <span className="font-semibold">{selIds.length}件を選択中</span>
          <button onClick={() => removeMany(selIds)} className="px-3 py-1 rounded-md bg-rose-600 hover:bg-rose-500 font-medium">選んだ品目を削除</button>
          {hasAdvance && <button onClick={() => setAdvanceMany(selIds, true)} className="px-3 py-1 rounded-md bg-white/15 hover:bg-white/25">先行納品にする</button>}
          {hasAdvance && <button onClick={() => setAdvanceMany(selIds, false)} className="px-3 py-1 rounded-md bg-white/15 hover:bg-white/25">先行納品から外す</button>}
          <button onClick={() => setSel([])} className="ml-auto underline text-white/80">選択を解除</button>
        </div>
      )}
      <div className="overflow-auto max-h-[72vh] rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="text-[13px] border-separate border-spacing-0" style={{ tableLayout: 'fixed', width: COLS.reduce((s, c) => s + c.w, 0), zoom }}>
          <colgroup>{COLS.map(c => <col key={c.k} style={{ width: c.w }} />)}</colgroup>
          <thead>
            <tr>
              {COLS.map(c => (
                <th key={c.k} className={`sticky top-0 bg-slate-50 text-slate-500 text-[12px] font-medium text-left px-2 py-2.5 whitespace-nowrap border-b border-slate-200 ${['qty', 'unit', 'incl'].includes(c.k) ? '!text-right' : ''} ${c.k === 'no' ? 'left-0 z-[4]' : c.k === 'name' ? 'left-[78px] z-[4]' : 'z-[3]'}`}>
                  {c.k === 'no' ? (
                    <div className="flex items-center justify-center gap-1">
                      <input type="checkbox" checked={filtered.length > 0 && filtered.every(i => sel.includes(i.id))} onChange={e => setSel(e.target.checked ? filtered.map(i => i.id) : [])} aria-label="表示中の品目をすべて選ぶ" />
                      <span>No</span>
                    </div>
                  ) : c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {groups.map(g => {
              const all = ordered.filter(i => i.category === g.category)
              const sub = sumItems(all)
              const isCollapsed = collapsed.includes(g.category)
              let prevSection: string | null = null
              return (
                <Fragment key={g.category}>
                  <tr>
                    <td colSpan={COLS.length} className="bg-slate-100 px-2 py-2 border-b border-slate-200">
                      <div className="sticky left-2 inline-flex items-center gap-3 flex-wrap">
                        <input type="checkbox" checked={g.items.length > 0 && g.items.every(i => sel.includes(i.id))} onChange={e => setSel(prev => e.target.checked ? Array.from(new Set([...prev, ...g.items.map(i => i.id)])) : prev.filter(x => !g.items.some(i => i.id === x)))} aria-label={`${g.category}の品目をすべて選ぶ`} />
                        <button onClick={() => setCollapsed(c => isCollapsed ? c.filter(x => x !== g.category) : [...c, g.category])} className="text-[14px] font-semibold text-slate-800 hover:text-slate-600" title="開閉">
                          {isCollapsed ? '▸' : '▾'} {g.category}
                        </button>
                        <span className="text-[12px] text-slate-500">{all.filter(counted).length}品目 ／ 税込 {formatYen(sub.incl)} ／ 税別 {formatYen(sub.excl)}</span>
                        <button onClick={() => addSection(g.category)} className="text-[12px] px-2 py-0.5 rounded border border-slate-300 text-slate-500 hover:bg-white">＋ 小見出し</button>
                      </div>
                    </td>
                  </tr>
                  {!isCollapsed && g.items.map(it => {
                    const showSection = it.section !== prevSection && !(prevSection === null && it.section === '')
                    prevSection = it.section
                    const warn = warnings.get(it.id)
                    const finished = it.done || it.status === '納品済' || it.status === 'キャンセル'
                    const bg = openId === it.id ? 'bg-sky-50' : warn ? 'bg-amber-50' : 'bg-white'
                    return (
                      <Fragment key={it.id}>
                        {showSection && (
                          <tr>
                            <td colSpan={COLS.length} className="bg-white px-2 pt-3 pb-1 border-b border-slate-100">
                              <div className="sticky left-2 inline-flex items-center gap-2">
                                <Txt value={it.section} onCommit={v => renameSection(it.category, it.section, v)} placeholder="（小見出しなし）" className="!w-56 !font-semibold !text-slate-500 !text-[12.5px]" />
                              </div>
                            </td>
                          </tr>
                        )}
                        <tr className={`h-12 ${finished ? 'opacity-55' : ''}`}>{COLS.map(c => renderCell(c.k, it, bg, warn))}</tr>
                      </Fragment>
                    )
                  })}
                  {!isCollapsed && (
                    <tr>
                      <td colSpan={COLS.length} className="bg-white border-b border-slate-200 px-2 py-1.5">
                        <div className="sticky left-2 inline-block">
                          <button onClick={() => addItem(g.category, all[all.length - 1]?.section ?? '')} className="text-[12.5px] px-2.5 py-1 rounded border border-dashed border-slate-300 text-slate-500 hover:bg-slate-50">＋ {g.category}に品目を追加</button>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
            {filtered.length === 0 && <tr><td colSpan={COLS.length} className="px-4 py-8 text-center text-slate-400">該当する品目がありません</td></tr>}
          </tbody>
        </table>
      </div>
      </>
    )
  }

  // ---- 先行納品の一覧（先行納品の印が付いた品目だけ。納品日の早い順）----
  const renderAdvance = () => {
    const list = ordered.filter(i => i.advance_delivery && counted(i))
      .sort((a, b) => (a.fixed_date || a.want_date || '9999').localeCompare(b.fixed_date || b.want_date || '9999') || a.sort_order - b.sort_order)
    const total = sumItems(list)
    return (
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-auto">
        <div className="flex flex-wrap items-baseline gap-3 px-4 py-3 border-b border-slate-100">
          <div className="text-[15px] font-semibold text-slate-800">先行納品リスト</div>
          <div className="text-[12.5px] text-slate-500">{list.length}品目 ／ 税込 {formatYen(total.incl)} ／ 税別 {formatYen(total.excl)}</div>
          <div className="text-[12px] text-slate-400 ml-auto">品目に印を付けるには、「社内用」で品目を選んで「先行納品にする」を押すか、「納品管理」の列の「先行納品」にチェックを入れます</div>
        </div>
        {!hasAdvance ? (
          <div className="px-4 py-8 text-center text-[13.5px] text-amber-800">先行納品の印を使うには、<code className="px-1 bg-amber-50 rounded">supabase-pj-budget-patch-053.sql</code> を Supabase で実行してください。</div>
        ) : list.length === 0 ? (
          <div className="px-4 py-8 text-center text-[13.5px] text-slate-500">先行納品の品目は、まだありません。</div>
        ) : (
          <table className="w-full text-[13px] min-w-[860px]">
            <thead>
              <tr className="text-slate-500 text-[12px] bg-slate-50">
                <th className="text-left font-medium px-3 py-2">項目</th><th className="text-left font-medium px-3 py-2">アイテム</th>
                <th className="text-right font-medium px-3 py-2">数量</th><th className="text-left font-medium px-3 py-2">配送情報（商品発送先）</th>
                <th className="text-left font-medium px-3 py-2">納品日</th><th className="text-left font-medium px-3 py-2">ステータス</th><th />
              </tr>
            </thead>
            <tbody>
              {list.map(it => (
                <tr key={it.id} className="border-t border-slate-100 align-top">
                  <td className="px-3 py-2 text-slate-600">{it.category}{it.section ? <div className="text-[11.5px] text-slate-400">{it.section}</div> : null}</td>
                  <td className="px-3 py-2"><span className="font-medium text-slate-900">{it.name || '（商品名なし）'}</span>{[it.spec, it.color].filter(Boolean).length > 0 && <div className="text-[11.5px] text-slate-400">{[it.spec, it.color].filter(Boolean).join(' ・ ')}</div>}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{it.qty}</td>
                  <td className="px-3 py-2 text-slate-600">{it.ship_to || <span className="text-slate-300">—</span>}</td>
                  <td className="px-3 py-2 tabular-nums">{it.fixed_date ? <>{ymd(it.fixed_date)}<span className="ml-1 text-[11px] text-emerald-700">確定</span></> : it.want_date ? <>{ymd(it.want_date)}<span className="ml-1 text-[11px] text-slate-400">希望</span></> : <span className="text-slate-300">未定</span>}</td>
                  <td className="px-3 py-2"><span className={`text-[12px] rounded-full px-2 py-0.5 ${STATUS_CLS[it.status] ?? 'bg-slate-100 text-slate-700'}`}>{it.status}</span></td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <button onClick={() => setOpenId(it.id)} className="text-[12px] px-2.5 py-1 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50">詳細 ›</button>
                    <button onClick={() => patch(it.id, { advance_delivery: false })} className="ml-1.5 text-[12px] px-2.5 py-1 rounded-lg border border-slate-200 text-slate-500 hover:text-rose-600">外す</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    )
  }

  // ---- 表（投資家用・読み取り専用）----
  const renderInvestor = () => {
    const vis = ordered.filter(i => iMap.has(i.id))
    const groups = groupByCategory(vis)
    return (
      <div className="overflow-auto max-h-[72vh] rounded-xl border border-slate-300 bg-white shadow-sm">
        <table className="w-full text-[13px] border-separate border-spacing-0">
          <thead>
            <tr className="bg-slate-700 text-white text-[12px]">
              {['No', '商品', '規格・カラー', '数量', '単価（税込）', '合計（税込）', '合計（税別）'].map((h, i) => <th key={h} className={`sticky top-0 bg-slate-700 px-2 py-2 font-semibold ${i >= 3 ? 'text-right' : 'text-left'}`}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {groups.map(g => {
              const sub = g.items.reduce((s, i) => ({ incl: s.incl + (iMap.get(i.id)?.incl ?? 0), excl: s.excl + (iMap.get(i.id)?.excl ?? 0) }), { incl: 0, excl: 0 })
              let prev: string | null = null
              return (
                <Fragment key={g.category}>
                  <tr><td colSpan={7} className="bg-amber-500 text-white font-semibold px-2 py-1.5">{g.category}<span className="ml-3 text-[12px] font-normal opacity-90">税込 {formatYen(sub.incl)} ／ 税別 {formatYen(sub.excl)}</span></td></tr>
                  {g.items.map(it => {
                    const l = iMap.get(it.id)!
                    const showSection = it.section !== prev && !(prev === null && it.section === '')
                    prev = it.section
                    return (
                      <Fragment key={it.id}>
                        {showSection && <tr><td colSpan={7} className="bg-sky-100 px-2 py-1 font-semibold text-sky-900 text-[12.5px]">{it.section || '（小見出しなし）'}</td></tr>}
                        <tr>
                          <td className="px-2 py-1.5 border-b border-slate-200 text-slate-500 text-center w-14">{numberOf.get(it.id)}</td>
                          <td className="px-2 py-1.5 border-b border-slate-200 font-medium">{it.name}</td>
                          <td className="px-2 py-1.5 border-b border-slate-200 text-slate-600">{[it.spec, it.color].filter(Boolean).join(' ')}</td>
                          <td className="px-2 py-1.5 border-b border-slate-200 text-right tabular-nums">{it.qty}</td>
                          <td className="px-2 py-1.5 border-b border-slate-200 text-right tabular-nums">{formatYen(l.unit)}</td>
                          <td className="px-2 py-1.5 border-b border-slate-200 text-right tabular-nums font-semibold">{formatYen(l.incl)}</td>
                          <td className="px-2 py-1.5 border-b border-slate-200 text-right tabular-nums text-slate-500">{formatYen(l.excl)}</td>
                        </tr>
                      </Fragment>
                    )
                  })}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    )
  }

  const Card = ({ title, m, sub }: { title: string; m: { incl: number; excl: number }; sub?: string }) => (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="text-[12.5px] text-slate-500">{title}</div>
      <div className="text-[22px] font-bold tabular-nums text-slate-900 leading-tight">{formatYen(m.incl)}<span className="text-[11.5px] font-normal text-slate-400 ml-1">税込</span></div>
      <div className="text-[13px] tabular-nums text-slate-500">{formatYen(m.excl)} <span className="text-[11.5px] text-slate-400">税別</span></div>
      {sub && <div className="text-[11.5px] text-slate-400 mt-0.5">{sub}</div>}
    </div>
  )

  const printGroups = groupByCategory(view !== 'investor' ? ordered : ordered.filter(i => iMap.has(i.id)))
  const ymd = (d: string | null) => (d ? d.replaceAll('-', '/') : '未定')

  return (
    <Shell projectId={id} projectName={project.name} projectStatus={project.status} active="ffe" wide onQuickAdded={load}>
      <style>{`@media print { @page { size: A4 landscape; margin: 10mm; } body { background: #fff !important; } * { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }`}</style>
      <datalist id="ffe-orderers">{lists.orderers.map(v => <option key={v} value={v} />)}</datalist>
      <datalist id="ffe-vendors">{lists.vendors.map(v => <option key={v} value={v} />)}</datalist>
      <datalist id="ffe-staff">{lists.staff.map(v => <option key={v} value={v} />)}</datalist>
      <datalist id="ffe-pay">{lists.pay.map(v => <option key={v} value={v} />)}</datalist>
      <datalist id="ffe-maker">{lists.makers.map(v => <option key={v} value={v} />)}</datalist>
      <datalist id="ffe-room">{lists.rooms.map(v => <option key={v} value={v} />)}</datalist>
      <datalist id="ffe-ship">{lists.ship.map(v => <option key={v} value={v} />)}</datalist>

      <div className="print:hidden">
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <h1 className="text-[20px] font-bold text-slate-900 mr-auto">FFE・OSE発注リスト</h1>
          <div className="inline-flex rounded-lg border border-slate-300 overflow-hidden bg-white text-[13.5px]">
            <button onClick={() => setView('internal')} className={`px-3.5 py-2 ${view === 'internal' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>社内用</button>
            <button onClick={() => setView('investor')} className={`px-3.5 py-2 ${view === 'investor' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}>投資家用</button>
            <button onClick={() => setView('advance')} className={`px-3.5 py-2 ${view === 'advance' ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`} title="先行納品の品目だけの一覧">先行納品{hasAdvance ? ` ${items.filter(i => i.advance_delivery && counted(i)).length}` : ''}</button>
          </div>
          <button onClick={() => setDialog('import')} className="text-[13.5px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">スプレッドシートから取り込む</button>
          <button onClick={() => setDialog('template')} className="text-[13.5px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">雛形から入れる</button>
          <button onClick={() => setDialog('copy')} className="text-[13.5px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">他の案件からコピー</button>
          {hasImg && missingImages > 0 && (
            <button onClick={fetchAllImages} disabled={!!bulkImg} className="text-[13.5px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              {bulkImg || `URLから画像を自動取得（画像なし ${missingImages}件）`}
            </button>
          )}
          <button onClick={() => setDialog('reflect')} className="text-[13.5px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">予実管理へ反映</button>
          <Link href={`/pjb/${id}/ffe/vendors`} className="text-[13.5px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">購入先別・請求書の突合</Link>
          <Link href={`/pjb/${id}/ffe/deliverables`} className="text-[13.5px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">納品物一覧（PDF）</Link>
          <button onClick={exportCsv} className="text-[13.5px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">CSV出力</button>
          <button onClick={() => window.print()} className="text-[13.5px] px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50">印刷／PDF</button>
        </div>

        {!hasCheck && <div className="mb-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[13px] px-3 py-2">「URL確認日」の欄を使うには、<code className="px-1 bg-white rounded">supabase-pj-budget-patch-029.sql</code> を Supabase で実行してください。</div>}
        {!hasMaker && <div className="mb-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[13px] px-3 py-2">「メーカー」「品番」の列を使うには、<code className="px-1 bg-white rounded">supabase-pj-budget-patch-033.sql</code> を Supabase で実行してください。</div>}
        {!hasRoom && <div className="mb-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[13px] px-3 py-2">「部屋」の列を使うには、<code className="px-1 bg-white rounded">supabase-pj-budget-patch-032.sql</code> を Supabase で実行してください。</div>}
        {!hasAdvance && <div className="mb-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[13px] px-3 py-2">「先行納品」の印を使うには、<code className="px-1 bg-white rounded">supabase-pj-budget-patch-053.sql</code> を Supabase で実行してください。</div>}
        {!hasImg && <div className="mb-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[13px] px-3 py-2">商品画像を使うには、<code className="px-1 bg-white rounded">supabase-pj-budget-patch-031.sql</code> を Supabase で実行してください。</div>}
        {imgReport.length > 0 && (
          <div className="mb-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[13px] px-3 py-2">
            <div className="flex items-center gap-2 font-medium">画像が取れなかった品目（{imgReport.length}件）<button onClick={() => setImgReport([])} className="ml-auto text-[12px] font-normal text-amber-800 hover:underline">閉じる</button></div>
            {imgReport.map((r, i) => <div key={i} className="mt-0.5">・{r.name}：{r.reason}</div>)}
            <div className="mt-1 text-[12px] text-amber-800">取れなかった品目は、商品ページの画像をコピーして、品目の「詳細」で ⌘V（Ctrl+V）を押して貼り付けてください。</div>
          </div>
        )}
        {msg && <div className="mb-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[13px] px-3 py-2">{msg}</div>}
        {trash && (
          <div className="mb-3 rounded-lg bg-slate-800 text-white text-[13px] px-3 py-2 flex items-center gap-3">
            {trash.length > 1 ? `${trash.length}件の品目を削除しました` : `「${trash[0].name || '（商品名なし）'}」を削除しました`}
            <button onClick={undoRemove} className="underline">元に戻す</button>
          </div>
        )}

        {/* 納品日・FIX期限・要確認事項 */}
        <div className="rounded-xl border border-slate-200 bg-white p-3 mb-3 grid gap-3 md:grid-cols-[auto_auto_1fr] items-start">
          <label className="text-[12.5px] text-slate-500">納品日
            <input type="date" key={settings.delivery_date ?? ''} defaultValue={settings.delivery_date ?? ''} onBlur={e => { if ((e.target.value || null) !== settings.delivery_date) saveSettings({ delivery_date: e.target.value || null }) }} className="block mt-1 border border-slate-300 rounded-lg px-2.5 py-1.5 text-[14px] text-slate-900" />
          </label>
          <label className="text-[12.5px] text-slate-500">発注リストFIX期限
            <input type="date" key={settings.fix_deadline ?? ''} defaultValue={settings.fix_deadline ?? ''} onBlur={e => { if ((e.target.value || null) !== settings.fix_deadline) saveSettings({ fix_deadline: e.target.value || null }) }} className="block mt-1 border border-slate-300 rounded-lg px-2.5 py-1.5 text-[14px] text-slate-900" />
          </label>
          <label className="text-[12.5px] text-slate-500">要確認事項（社内メモ。印刷には、社内用のときだけ載ります）
            <textarea key={settings.notes} defaultValue={settings.notes} rows={2} onBlur={e => { if (e.target.value !== settings.notes) saveSettings({ notes: e.target.value }) }} placeholder="例）ECサイト品の家具は倉庫保管が必要か確認" className="block mt-1 w-full border border-slate-300 rounded-lg px-2.5 py-1.5 text-[13.5px] text-slate-900" />
          </label>
        </div>

        {view === 'internal' ? (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5 mb-3">
              <Card title="原価合計" m={summary.total} sub={`${items.filter(counted).length}品目（キャンセルを除く）`} />
              <Card title="BNS手配FFE" m={summary.bns} />
              <Card title="デザイナー手配" m={summary.designer} sub="発注者が「デザイナー」の品目" />
              <Card title="分離発注" m={summary.separate} />
              <Card title="セカイズ代理発注の総額" m={proxyTotal} sub={`${proxyItems.length}品目（発注者か購入先がセカイズ）`} />
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 mb-3">
              <div className="flex flex-wrap items-baseline gap-2 mb-1">
                <div className="text-[13px] font-semibold text-slate-700">支払月ごとの合計（税込）</div>
                <div className="text-[11.5px] text-slate-400">「発注済み」＝ステータスが発注済・納品済／「未発注」＝未選定・選定済・保留（キャンセルは入りません）。行を押すと、その支払月の品目だけを表示します</div>
              </div>
              {paySum.rows.length === 0 ? <div className="text-[13px] text-slate-400 py-2">品目がありません</div> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[13px] min-w-[560px]">
                    <thead><tr className="text-slate-400 text-[12px]"><th className="text-left font-normal">支払月</th><th className="text-right font-normal">品目</th><th className="text-right font-normal">合計</th><th className="text-right font-normal">うち発注済み</th><th className="text-right font-normal">うち未発注</th></tr></thead>
                    <tbody>
                      {paySum.rows.map(r => (
                        <tr key={r.label} onClick={() => setPayF(payF === r.label ? 'all' : r.label)} className={`border-t border-slate-100 cursor-pointer hover:bg-slate-50 ${payF === r.label ? 'bg-sky-50' : ''}`}>
                          <td className={`py-1 ${r.label === PAY_MONTH_NONE ? 'text-slate-400' : ''}`}>{r.label}</td>
                          <td className="text-right tabular-nums">{r.count}</td>
                          <td className="text-right tabular-nums font-medium">{formatYen(r.incl)}</td>
                          <td className="text-right tabular-nums text-amber-800">{formatYen(r.ordered)}</td>
                          <td className="text-right tabular-nums text-slate-500">{formatYen(r.unordered)}</td>
                        </tr>
                      ))}
                      <tr className="border-t border-slate-300 font-semibold"><td className="py-1">合計</td><td className="text-right tabular-nums">{paySum.total.count}</td><td className="text-right tabular-nums">{formatYen(paySum.total.incl)}</td><td className="text-right tabular-nums text-amber-800">{formatYen(paySum.total.ordered)}</td><td className="text-right tabular-nums text-slate-500">{formatYen(paySum.total.unordered)}</td></tr>
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-3 mb-3 grid gap-4 md:grid-cols-2">
              <div>
                <div className="text-[13px] font-semibold text-slate-700 mb-1">BNS手配FFEの内訳</div>
                <table className="w-full text-[13px]">
                  <thead><tr className="text-slate-400 text-[12px]"><th className="text-left font-normal">区分</th><th className="text-right font-normal">品目</th><th className="text-right font-normal">税別</th><th className="text-right font-normal">税込</th></tr></thead>
                  <tbody>
                    {summary.categories.map(c => (
                      <tr key={c.category} className="border-t border-slate-100"><td className="py-1">{c.category}</td><td className="text-right tabular-nums">{c.count}</td><td className="text-right tabular-nums">{formatYen(c.excl)}</td><td className="text-right tabular-nums">{formatYen(c.incl)}</td></tr>
                    ))}
                    <tr className="border-t border-slate-300 font-semibold"><td className="py-1">計</td><td /><td className="text-right tabular-nums">{formatYen(summary.bns.excl)}</td><td className="text-right tabular-nums">{formatYen(summary.bns.incl)}</td></tr>
                  </tbody>
                </table>
              </div>
              <div>
                <div className="text-[13px] font-semibold text-slate-700 mb-1">進み具合</div>
                <div className="flex flex-wrap gap-1.5 mb-3">
                  {FFE_STATUSES.map(s => {
                    const n = items.filter(i => i.status === s).length
                    return <button key={s} onClick={() => setStatusF(statusF === s ? 'all' : s)} className={`text-[12.5px] px-2.5 py-1 rounded-full ${STATUS_CLS[s]} ${statusF === s ? 'ring-2 ring-slate-700' : ''}`}>{s} {n}</button>
                  })}
                </div>
                <div className="mb-3">
                  <div className="flex items-baseline justify-between text-[12.5px] mb-1">
                    <span className="text-slate-600">記入状況（ステータスに必要な項目）</span>
                    <span className="font-semibold tabular-nums text-slate-800">{Math.round(comp.rate * 100)}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden"><div className={`h-full ${comp.rate >= 1 ? 'bg-emerald-500' : 'bg-amber-400'}`} style={{ width: `${Math.round(comp.rate * 100)}%` }} /></div>
                  <button onClick={() => setMissOnly(v => !v)} className={`mt-2 text-[13px] px-3 py-1.5 rounded-lg border ${comp.rows > 0 ? 'border-rose-300 bg-rose-50 text-rose-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'} ${missOnly ? 'ring-2 ring-rose-400' : ''}`}>
                    {comp.rows > 0 ? `記入漏れ ${comp.rows}件（押すと、その行だけ表示）` : '✓ 記入漏れはありません'}
                  </button>
                </div>
                <button onClick={() => setWarnOnly(w => !w)} className={`text-[13px] px-3 py-1.5 rounded-lg border ${warnCount > 0 ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-slate-200 text-slate-500'} ${warnOnly ? 'ring-2 ring-amber-400' : ''}`}>
                  {warnCount > 0 ? `⚠ 要確認 ${warnCount}件（押すと、その行だけ表示）` : '要確認の行はありません'}
                </button>
              </div>
            </div>
          </>
        ) : view === 'investor' ? (
          <div className="mb-3 grid gap-2.5 lg:grid-cols-[1fr_auto]">
            <div className="rounded-xl border border-slate-200 bg-white p-3 text-[13px] text-slate-600 leading-relaxed">
              社内の金額は一切変わりません。「見せない」にした品目（{ordered.filter(i => i.investor_mode === 'hide' && counted(i)).length}件・計 {formatYen(iv.hiddenTotal)}）は表に出さず、その金額を「表示」の品目の単価に、金額の大きさに応じて上乗せしています。
              {iv.noAbsorber && <div className="mt-1 text-rose-700 font-medium">上乗せを受ける品目（「表示」で金額のある品目）がないため、合計が社内と合いません。</div>}
              {!iv.noAbsorber && iv.remainder !== 0 && <div className="mt-1 text-rose-700 font-medium">端数 {formatYen(iv.remainder)} を、単価に割り振れませんでした（数量が2以上の品目だけのため）。</div>}
            </div>
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3 min-w-[260px]">
              <div className="text-[12.5px] text-slate-500">投資家に見せる合計</div>
              <div className="text-[22px] font-bold tabular-nums">{formatYen(iv.investorTotal)}<span className="text-[11.5px] font-normal text-slate-400 ml-1">税込</span></div>
              <div className="text-[13px] tabular-nums text-slate-500">{formatYen(iv.excl)} <span className="text-[11.5px] text-slate-400">税別</span></div>
              <div className={`text-[12.5px] mt-1 font-medium ${iv.investorTotal === iv.internalTotal ? 'text-emerald-700' : 'text-rose-700'}`}>
                {iv.investorTotal === iv.internalTotal ? `✓ 社内の合計（${formatYen(iv.internalTotal)}）と一致` : `社内の合計 ${formatYen(iv.internalTotal)} と ${formatYen(iv.investorTotal - iv.internalTotal)} 違います`}
              </div>
            </div>
          </div>
        ) : null}

        {view === 'internal' && (
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <div className="flex flex-wrap gap-1.5">
              <button onClick={() => setCat('all')} className={`text-[13px] px-3 py-1.5 rounded-full border ${cat === 'all' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'}`}>すべて {items.length}</button>
              {cats.map(c => (
                <button key={c} onClick={() => setCat(c)} className={`text-[13px] px-3 py-1.5 rounded-full border ${cat === c ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'}`}>{c} {catCounts(c)}</button>
              ))}
            </div>
            <select value={orderer} onChange={e => setOrderer(e.target.value)} className="text-[13px] border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">
              <option value="all">発注者：すべて</option>
              {lists.orderers.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
            {hasRoom && (
              <select value={roomF} onChange={e => setRoomF(e.target.value)} className="text-[13px] border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">
                <option value="all">部屋：すべて</option>
                {lists.rooms.map(o => <option key={o} value={o}>{o}</option>)}
                <option value="__none">未設定</option>
              </select>
            )}
            <select value={statusF} onChange={e => setStatusF(e.target.value)} className="text-[13px] border border-slate-300 rounded-lg px-2.5 py-1.5 bg-white">
              <option value="all">ステータス：すべて</option>
              {FFE_STATUSES.map(s => <option key={s}>{s}</option>)}
            </select>
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="商品名・購入先などで検索" className="text-[13px] border border-slate-300 rounded-lg px-3 py-1.5 bg-white w-60" />
            <button onClick={() => setHideDone(v => !v)} className={`text-[13px] px-3 py-1.5 rounded-lg border ${hideDone ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-300'}`} title="納品済・完了・キャンセルの行を隠します">未完了のみ</button>
            {payF !== 'all' && <span className="text-[13px] px-3 py-1.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-800">支払月：{payF}</span>}
            {(cat !== 'all' || orderer !== 'all' || roomF !== 'all' || statusF !== 'all' || payF !== 'all' || q || warnOnly || hideDone || missOnly) && (
              <button onClick={() => { setCat('all'); setOrderer('all'); setRoomF('all'); setStatusF('all'); setPayF('all'); setQ(''); setWarnOnly(false); setHideDone(false); setMissOnly(false) }} className="text-[13px] text-blue-600 underline">絞り込みを解除</button>
            )}
          </div>
        )}

        {view === 'internal' && items.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 mb-2">
            <span className="text-[12.5px] text-slate-500 mr-1">表示する列</span>
            {PRESETS.map(pr => (
              <button key={pr.k} onClick={() => setPreset(pr.k)} className={`text-[13px] px-3 py-1.5 rounded-full border ${preset === pr.k ? 'bg-emerald-800 text-white border-emerald-800' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'}`}>{pr.label}</button>
            ))}
            <span className="text-[12px] text-slate-400 ml-1">行の「詳細 ›」で、すべての項目を編集できます</span>
            <span className="text-[12.5px] text-slate-500 ml-auto mr-1">表の大きさ</span>
            {SCALES.map(sc => (
              <button key={sc.k} onClick={() => setScale(sc.k)} className={`text-[13px] px-3 py-1.5 rounded-full border ${scale === sc.k ? 'bg-emerald-800 text-white border-emerald-800' : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'}`}>{sc.label}</button>
            ))}
          </div>
        )}

        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-[14px] text-slate-500">
            まだ品目がありません。<br />
            <span className="text-[13px]">上の「スプレッドシートから取り込む」「他の案件からコピー」、または下の ＋ から追加してください。</span>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              {FFE_CATEGORIES.map(c => <button key={c} onClick={() => addItem(c, '')} className="text-[13px] px-3 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50">＋ {c}</button>)}
            </div>
          </div>
        ) : view === 'advance' ? renderAdvance() : view === 'internal' ? renderInternal() : renderInvestor()}
        <p className="text-[12px] text-slate-400 mt-2">金額は税込の単価を入力します。税別は「合計（税込）÷1.1」を1行ずつ四捨五入、全体の合計は行の合計を足し上げています。キャンセルの品目は合計に入りません。URLの「↗」を押すと、その日が「URL確認日」に自動で入ります。サイトで見た最新の金額は、そのまま「単価」に入力してください。</p>
      </div>

      {/* 印刷／PDF */}
      <div className="hidden print:block text-slate-900 text-[10px]">
        <div className="bg-[#1b3350] text-white px-3 py-2 text-[16px] font-bold">FFE・OSE発注リスト｜{projName}{view !== 'investor' ? '（社内用）' : ''}</div>
        <div className="flex gap-6 px-1 py-1.5 text-[10.5px]">
          <span>納品日：{ymd(settings.delivery_date)}</span><span>発注リストFIX期限：{ymd(settings.fix_deadline)}</span>
          <span className="ml-auto font-semibold">合計 税込 {formatYen(view !== 'investor' ? summary.total.incl : iv.investorTotal)} ／ 税別 {formatYen(view !== 'investor' ? summary.total.excl : iv.excl)}</span>
        </div>
        <table className="w-full border-collapse">
          <thead>
            <tr className="bg-slate-200 text-[9.5px]">
              {(view !== 'investor'
                ? ['No', '商品', '規格・カラー', '数量', '単価（税込）', '合計（税込）', '発注者', '購入先', 'ステータス', '納品日', '備考']
                : ['No', '商品', '規格・カラー', '数量', '単価（税込）', '合計（税込）', '合計（税別）']
              ).map(h => <th key={h} className="border border-slate-400 px-1 py-0.5 font-semibold">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {printGroups.map(g => {
              const span = view !== 'investor' ? 11 : 7
              const sub = view !== 'investor' ? sumItems(g.items) : g.items.reduce((s, i) => ({ incl: s.incl + (iMap.get(i.id)?.incl ?? 0), excl: s.excl + (iMap.get(i.id)?.excl ?? 0) }), { incl: 0, excl: 0 })
              let prev: string | null = null
              return (
                <Fragment key={g.category}>
                  <tr className="bg-amber-100"><td colSpan={span} className="border border-slate-400 px-1.5 py-0.5 font-bold">{g.category}　<span className="font-normal">税込 {formatYen(sub.incl)} ／ 税別 {formatYen(sub.excl)}</span></td></tr>
                  {g.items.map(it => {
                    const sec = it.section !== prev && !(prev === null && it.section === '')
                    prev = it.section
                    const l = iMap.get(it.id)
                    const incl = lineIncl(it)
                    return (
                      <Fragment key={it.id}>
                        {sec && <tr className="bg-sky-50"><td colSpan={span} className="border border-slate-300 px-1.5 py-0.5 font-semibold">{it.section || '（小見出しなし）'}</td></tr>}
                        <tr style={{ breakInside: 'avoid' }}>
                          <td className="border border-slate-300 px-1 text-center">{numberOf.get(it.id)}</td>
                          <td className="border border-slate-300 px-1 font-medium">{it.name}</td>
                          <td className="border border-slate-300 px-1">{[it.spec, it.color].filter(Boolean).join(' ')}</td>
                          <td className="border border-slate-300 px-1 text-right">{it.qty}</td>
                          {view !== 'investor' ? (
                            <>
                              <td className="border border-slate-300 px-1 text-right">{formatYen(it.unit_price)}</td>
                              <td className="border border-slate-300 px-1 text-right font-semibold">{counted(it) ? formatYen(incl) : '—'}</td>
                              <td className="border border-slate-300 px-1">{it.orderer}</td>
                              <td className="border border-slate-300 px-1">{it.vendor}</td>
                              <td className="border border-slate-300 px-1">{it.status}</td>
                              <td className="border border-slate-300 px-1">{it.fixed_date ? ymd(it.fixed_date) : it.want_date ? `${ymd(it.want_date)}（希望）` : ''}</td>
                              <td className="border border-slate-300 px-1">{it.note}</td>
                            </>
                          ) : (
                            <>
                              <td className="border border-slate-300 px-1 text-right">{formatYen(l?.unit)}</td>
                              <td className="border border-slate-300 px-1 text-right font-semibold">{formatYen(l?.incl)}</td>
                              <td className="border border-slate-300 px-1 text-right">{formatYen(l?.excl)}</td>
                            </>
                          )}
                        </tr>
                      </Fragment>
                    )
                  })}
                </Fragment>
              )
            })}
          </tbody>
        </table>
        {view !== 'investor' && settings.notes.trim() && (
          <div className="mt-2 border border-slate-300 bg-slate-50 px-2 py-1.5 whitespace-pre-wrap"><b>要確認事項</b>{'\n'}{settings.notes}</div>
        )}
      </div>

      {openItem && (
        <DetailPanel
          item={openItem} warns={warnings.get(openItem.id)} hasCheck={hasCheck} hasRoom={hasRoom} hasMaker={hasMaker} hasAdvance={hasAdvance} hasImg={hasImg} imgBusy={imgBusy.includes(openItem.id)} cats={cats}
          onImageFile={f => putImage(openItem, f)} onImageFromUrl={() => fetchImage(openItem)} onImageZoom={() => setZoomId(openItem.id)}
          position={filtered.findIndex(i => i.id === openItem.id)} total={filtered.length}
          onPrev={() => { const k = filtered.findIndex(i => i.id === openItem.id); if (k > 0) setOpenId(filtered[k - 1].id) }}
          onNext={() => { const k = filtered.findIndex(i => i.id === openItem.id); if (k >= 0 && k < filtered.length - 1) setOpenId(filtered[k + 1].id) }}
          onClose={() => setOpenId(null)}
          patch={p => patch(openItem.id, p)}
          onStatus={s => changeStatus(openItem, s)}
          onUrl={v => commitUrl(openItem, v)}
          onMove={d => move(openItem, d)}
          onRemove={async () => { if (await removeItem(openItem)) setOpenId(null) }}
        />
      )}
      {zoomId && items.find(i => i.id === zoomId)?.image_url && (
        <ImageZoom item={items.find(i => i.id === zoomId)!} onClose={() => setZoomId(null)} onOpenDetail={() => { setOpenId(zoomId); setZoomId(null) }} />
      )}
      {ask && items.find(i => i.id === ask.id) && (
        <StatusAsk item={items.find(i => i.id === ask.id)!} status={ask.status} keys={ask.keys} patch={p => patch(ask.id, p)} onClose={() => setAsk(null)} />
      )}
      {dialog === 'import' && <ImportDialog onClose={() => setDialog(null)} onImport={bulkInsert} />}
      {dialog === 'reflect' && <ReflectDialog projectId={id} items={items} onClose={() => setDialog(null)} />}
      {dialog === 'template' && <TemplateDialog existing={items.length} onClose={() => setDialog(null)} onAdd={list => bulkInsert(list)} />}
      {dialog === 'copy' && <CopyDialog projectId={id} onClose={() => setDialog(null)} onCopied={items => bulkInsert(items)} />}
    </Shell>
  )
}
