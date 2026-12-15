'use client'

import { useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { BUSINESSES, STAFF_FIELDS, normalizeBusiness, type StaffKey } from '@/lib/pjb/constants'
import { fiscalYearOf, currentFiscal, dateToMonthInput, monthInputToDate } from '@/lib/pjb/fiscal'
import { logActivity } from '@/lib/pjb/activity'
import { isCommitEnter } from './ui'
import { ProjectAssignees } from './AssigneeEditor'
import { uploadProjectImage, useImageUrls, imagePosCss } from '@/lib/pjb/projectImage'
import type { Project } from '@/lib/pjb/types'

// 案件の基本情報：事業・売上計上月・担当者（進行管理／品質管理／設計会社／施工会社／クライアント）。すべて任意で、いつでも編集できる
function Field({ label, hint, hintTone, value, onSave, list, type = 'text', need }: { label: string; hint?: string; hintTone?: 'accent' | 'warn'; value: string; onSave: (v: string) => void; list?: string; type?: string; need?: boolean }) {
  const [v, setV] = useState(value)
  useEffect(() => { setV(value) }, [value])
  return (
    <label className="grid gap-1 content-start">
      <span className="flex items-baseline justify-between gap-2 text-[12px] text-slate-500">
        <span>{label}{need && !value && <span className="ml-1.5 px-1.5 py-px rounded bg-amber-100 text-amber-800 text-[11px] font-medium">要入力</span>}</span>
        {hint && <span className={hintTone === 'accent' ? 'text-emerald-700 font-medium' : hintTone === 'warn' ? 'text-amber-700 font-medium' : 'text-slate-400'}>{hint}</span>}
      </span>
      <input
        type={type} list={list} value={v} placeholder="未設定"
        onChange={e => setV(e.target.value)}
        onBlur={() => { if (v !== value) onSave(v) }}
        onKeyDown={e => { if (isCommitEnter(e)) (e.target as HTMLInputElement).blur() }}
        className={`border rounded-lg px-3 py-2 text-[14px] ${need && !value ? 'border-amber-400 bg-amber-50' : 'border-slate-200 bg-white'}`}
      />
    </label>
  )
}

export default function ProjectInfoPanel({ project, onChanged }: { project: Project; onChanged: () => void }) {
  const [people, setPeople] = useState<string[]>([])
  const [companies, setCompanies] = useState<string[]>([])

  // 入力の候補（これまでに入れた名前）
  useEffect(() => {
    supabase.from('pjb_projects').select('pm_name, qa_name, design_company, contractor_company, client_name').then(({ data, error }) => {
      if (error || !data) return
      const uniq = (xs: Array<string | null | undefined>) => Array.from(new Set(xs.filter((x): x is string => !!x && x.trim() !== ''))).sort()
      const rows = data as Array<Record<string, string | null>>
      setPeople(uniq(rows.flatMap(r => [r.pm_name, r.qa_name])))
      setCompanies(uniq(rows.flatMap(r => [r.design_company, r.contractor_company, r.client_name])))
    })
  }, [])

  const save = async (patch: Partial<Project>, label: string, before: unknown, after: unknown) => {
    const { error } = await supabase.from('pjb_projects').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', project.id)
    if (error) { alert(`保存に失敗しました：${error.message}（SQLパッチ017・018・021を実行していない場合は、先に実行してください）`); return }
    await logActivity({ projectId: project.id, action: 'update', entityType: 'project', entityLabel: label, before: String(before ?? ''), after: String(after ?? '') })
    onChanged()
  }

  const fy = fiscalYearOf(project.sales_month)
  const nowFy = currentFiscal().year
  // 引渡日の月と計上月が違うとき（会計ルールは「引渡月に計上」）
  const handoverGap = !!project.handover_date && project.handover_date.slice(0, 7) !== (project.sales_month ?? '').slice(0, 7)

  const staffField = (f: typeof STAFF_FIELDS[number]) => (
    <Field
      key={f.key} label={f.label} value={(project[f.key as StaffKey] as string | null | undefined) ?? ''}
      list={f.kind === 'person' ? 'pjb-people' : 'pjb-companies'}
      onSave={v => save({ [f.key]: v.trim() || null } as Partial<Project>, f.label, project[f.key as StaffKey], v.trim())}
    />
  )

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 mb-5">
      <datalist id="pjb-people">{people.map(p => <option key={p} value={p} />)}</datalist>
      <datalist id="pjb-companies">{companies.map(p => <option key={p} value={p} />)}</datalist>
      <div className="flex items-baseline justify-between gap-2 mb-3 flex-wrap">
        <span className="text-[14px] font-semibold text-slate-900">案件情報</span>
        <span className="text-[12px] text-slate-400"><span className="inline-block w-3 h-3 rounded-sm bg-amber-100 border border-amber-400 align-[-2px] mr-1" />黄色は、入力が必要な欄です。あとからいつでも入力・変更できます</span>
      </div>
      {project.hotel_name === undefined && <div className="mb-3 text-[12.5px] rounded-md border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2"><code className="px-1 bg-white rounded">supabase-pj-budget-patch-051.sql</code> を、PJ予算管理のSupabaseで実行すると、ホテル名・物件名・画像を入れられます。</div>}
      {project.hotel_name !== undefined && (
        <div className="mb-4 pb-4 border-b border-slate-100 grid gap-3 lg:grid-cols-[14rem_1fr]">
          <ProjectImage project={project} onSaved={onChanged} save={save} />
          <div className="grid gap-3 sm:grid-cols-2 content-start">
            <Field label="ホテル名" value={project.hotel_name ?? ''} hint="一覧のカードに出ます"
              onSave={v => save({ hotel_name: v.trim() || null }, 'ホテル名', project.hotel_name, v.trim())} />
            <Field label="物件名" value={project.property_name ?? ''} hint="一覧のカードに出ます"
              onSave={v => save({ property_name: v.trim() || null }, '物件名', project.property_name, v.trim())} />
            <div className="sm:col-span-2">
              <Field label="住所" value={project.address ?? ''}
                onSave={v => save({ address: v.trim() || null }, '住所', project.address, v.trim())} />
            </div>
            <Field label="運営会社" value={project.operator_name ?? ''} list="pjb-companies"
              onSave={v => save({ operator_name: v.trim() || null }, '運営会社', project.operator_name, v.trim())} />
          </div>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="grid gap-1 content-start">
          <span className="text-[12px] text-slate-500">事業</span>
          <select
            value={project.business ? normalizeBusiness(project.business) : ''}
            onChange={e => save({ business: e.target.value || null }, '事業', project.business || '未分類', e.target.value || '未分類')}
            className="border border-slate-200 rounded-lg px-3 py-2 text-[14px] bg-white"
          >
            <option value="">未分類</option>
            {BUSINESSES.map(b => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>
        <Field
          label="売上計上月（その月に売上が立つ）" type="month" need value={dateToMonthInput(project.sales_month)}
          hint={handoverGap ? `引渡日（${project.handover_date}）の月と違います。計上は引渡月です` : fy !== null ? `${fy}年度${fy === nowFy ? '（今期売上）' : ''}` : undefined} hintTone={handoverGap ? 'warn' : fy === nowFy ? 'accent' : undefined}
          onSave={v => {
            if (project.recognition_status === '確定' && !confirm('この案件は、売上の計上を確定済みです。計上月を変えると、経理会社に共有した内容とずれます。変えますか？')) return
            save({ sales_month: monthInputToDate(v) }, '売上計上月', project.sales_month, monthInputToDate(v))
          }}
        />
        {project.group_id && (
          <Field
            label="期の名前（例：2期）" value={project.period_label ?? ''}
            hint="売上計上月・予算・発注・スケジュールは、期ごとに別々です"
            onSave={v => save({ period_label: v.trim() || null }, '期の名前', project.period_label, v.trim())}
          />
        )}
        {STAFF_FIELDS.filter(f => f.key !== 'pm_name' && f.key !== 'qa_name').map(f => staffField(f))}
      </div>

      <div className="mt-4 pt-3 border-t border-slate-100">
        <div className="text-[13px] font-semibold text-slate-700 mb-2">社内の担当者 <span className="font-normal text-slate-400">（役割ごとに複数名OK。リソース管理の負荷計算に使います）</span></div>
        <ProjectAssignees
          project={project} onChanged={onChanged}
          fallback={<div className="grid gap-3 sm:grid-cols-2">{STAFF_FIELDS.filter(f => f.key === 'pm_name' || f.key === 'qa_name').map(f => staffField(f))}</div>}
        />
      </div>

      <div className="mt-4 pt-3 border-t border-slate-100">
        <div className="text-[13px] font-semibold text-slate-700 mb-2">リソース管理用 <span className="font-normal text-slate-400">（任意。工程・OPEN日はスケジュールから自動で取ります）</span></div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field
            label="ステイ期間の開始月" type="month" value={dateToMonthInput(project.stay_start)}
            onSave={v => save({ stay_start: monthInputToDate(v) }, 'ステイ期間の開始月', project.stay_start, monthInputToDate(v))}
          />
          <Field
            label="ステイ期間の終了月" type="month" value={dateToMonthInput(project.stay_end)}
            onSave={v => save({ stay_end: monthInputToDate(v) }, 'ステイ期間の終了月', project.stay_end, monthInputToDate(v))}
          />
          <Field
            label="案件別調整係数（空欄＝1.0）" value={project.load_factor == null ? '' : String(project.load_factor)}
            onSave={v => {
              const t = v.trim()
              if (t !== '' && (isNaN(Number(t)) || Number(t) < 0)) { alert('0以上の数字で入力してください（例：1.2）'); return }
              save({ load_factor: t === '' ? null : Number(t) }, '案件別調整係数', project.load_factor, t)
            }}
          />
        </div>
      </div>
    </div>
  )
}


// 案件の画像：一覧のカードに出て、案件を見分けやすくする
function ProjectImage({ project, onSaved, save }: { project: Project; onSaved: () => void; save: (patch: Partial<Project>, label: string, before: unknown, after: unknown) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const urls = useImageUrls([project.image_path])
  const url = project.image_path ? urls.get(project.image_path) : undefined
  const pick = async (f: File | undefined | null) => {
    if (!f) return
    setBusy(true)
    const r = await uploadProjectImage(project.id, f)
    if (r.error || !r.path) { setBusy(false); alert(r.error ?? '保存できませんでした'); return }
    await save(project.image_pos === undefined ? { image_path: r.path } : { image_path: r.path, image_pos: null }, '案件の画像', project.image_path ?? '', r.path)
    setBusy(false); onSaved()
  }
  // コピーした画像を、このページで貼り付け（Cmd+V／Ctrl+V）できるようにする。文字を入力している最中は、何もしない
  const pickRef = useRef(pick)
  pickRef.current = pick
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      const f = Array.from(e.clipboardData?.files ?? []).find(x => x.type.startsWith('image/'))
      if (!f) return
      e.preventDefault()
      pickRef.current(f)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [])
  const [over, setOver] = useState(false)
  return (
    <div>
      <div className="text-[12px] text-slate-500 mb-1">案件の画像<span className="text-slate-400">（一覧のカードに出ます）</span></div>
      <div
        onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); pick(Array.from(e.dataTransfer.files).find(x => x.type.startsWith('image/'))) }}
        className={`relative aspect-[4/3] rounded-lg border border-dashed overflow-hidden flex items-center justify-center ${over ? 'border-blue-500 bg-blue-50' : 'border-slate-300 bg-slate-50'}`}>
        {url
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={url} alt="案件の画像" className="w-full h-full object-cover" style={{ objectPosition: imagePosCss(project.image_pos) }} />
          : <span className="text-[12px] text-slate-400 px-3 text-center leading-relaxed">{project.image_path ? '読み込み中…' : <>画像を、コピーして貼り付け<br />（Cmd+V／Ctrl+V）<br />または、ここへドラッグ</>}</span>}
      </div>
      <div className="flex items-center gap-3 mt-1.5 text-[12.5px]">
        <label className={`text-blue-600 hover:underline cursor-pointer ${busy ? 'opacity-40 pointer-events-none' : ''}`}>
          {busy ? '保存中…' : project.image_path ? '画像を変える' : '画像を選ぶ'}
          <input type="file" accept="image/*" className="hidden" onChange={e => { pick(e.target.files?.[0]); e.target.value = '' }} />
        </label>
        {project.image_path && !busy && <button onClick={() => { if (confirm('この案件の画像を外しますか？')) save({ image_path: null }, '案件の画像', project.image_path, '').then(onSaved) }} className="text-slate-400 hover:text-rose-600">外す</button>}
      </div>
    </div>
  )
}
