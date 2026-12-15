'use client'

import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { parseImagePos } from '@/lib/pjb/projectImage'

// 案件の画像の「見せる位置」を決める画面。カードと同じ比率（16:10）の枠の中で、画像をドラッグして動かす
export default function ImagePosModal({ url, initial, onSave, onClose }: {
  url: string
  initial?: string | null
  onSave: (pos: string) => Promise<void>
  onClose: () => void
}) {
  const [pos, setPos] = useState(parseImagePos(initial))
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const frameRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ sx: number; sy: number; px: number; py: number } | null>(null)

  // 枠からはみ出している量（px）。はみ出していない向きには、動かせない
  const overflow = () => {
    const r = frameRef.current?.getBoundingClientRect()
    if (!r || !nat) return { ox: 0, oy: 0 }
    const k = Math.max(r.width / nat.w, r.height / nat.h)
    return { ox: Math.max(0, nat.w * k - r.width), oy: Math.max(0, nat.h * k - r.height) }
  }
  const { ox, oy } = overflow()
  const canX = ox > 1, canY = oy > 1
  const clamp = (n: number) => Math.min(100, Math.max(0, n))

  const onDown = (e: React.PointerEvent) => {
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { sx: e.clientX, sy: e.clientY, px: pos.x, py: pos.y }
  }
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const o = overflow()
    setPos({
      x: o.ox > 1 ? clamp(d.px - ((e.clientX - d.sx) / o.ox) * 100) : d.px,
      y: o.oy > 1 ? clamp(d.py - ((e.clientY - d.sy) / o.oy) * 100) : d.py,
    })
  }
  const onUp = () => { drag.current = null }

  const save = async () => {
    setBusy(true)
    await onSave(`${Math.round(pos.x)} ${Math.round(pos.y)}`)
    setBusy(false)
  }

  // カードの中（リンクの中）から開くので、クリックがカードに伝わって案件のページへ移らないよう、ここで止める
  return createPortal(
    <div onClick={e => { e.stopPropagation() }} onMouseDown={e => e.stopPropagation()}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-[560px] rounded-xl bg-white p-5 shadow-xl">
        <div className="text-[15px] font-semibold text-slate-900">画像の表示位置を調整</div>
        <p className="mt-1 text-[12.5px] text-slate-500 leading-relaxed">
          {nat && !canX && !canY
            ? 'この画像は、枠にちょうど収まっているので、動かせません。'
            : '枠の中で、画像をドラッグして、カードに見せたい位置に合わせてください。（枠の中が、カードに出る範囲です）'}
        </p>
        <div ref={frameRef}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
          className={`relative mt-3 aspect-[16/10] w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-100 select-none ${canX || canY ? 'cursor-grab active:cursor-grabbing' : ''}`}
          style={{ touchAction: 'none' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="" draggable={false}
            onLoad={e => setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            className="h-full w-full object-cover pointer-events-none"
            style={{ objectPosition: `${pos.x}% ${pos.y}%` }} />
        </div>
        <div className="mt-3 space-y-2">
          {canY && (
            <label className="flex items-center gap-3 text-[12.5px] text-slate-600">
              <span className="w-12 shrink-0">上下</span>
              <input type="range" min={0} max={100} value={Math.round(pos.y)} onChange={e => setPos(p => ({ ...p, y: Number(e.target.value) }))} className="flex-1" />
              <span className="w-24 shrink-0 text-right text-slate-400">上 ← → 下</span>
            </label>
          )}
          {canX && (
            <label className="flex items-center gap-3 text-[12.5px] text-slate-600">
              <span className="w-12 shrink-0">左右</span>
              <input type="range" min={0} max={100} value={Math.round(pos.x)} onChange={e => setPos(p => ({ ...p, x: Number(e.target.value) }))} className="flex-1" />
              <span className="w-24 shrink-0 text-right text-slate-400">左 ← → 右</span>
            </label>
          )}
        </div>
        <div className="mt-4 flex items-center justify-between">
          <button type="button" onClick={() => setPos({ x: 50, y: 50 })} className="text-[12.5px] text-slate-500 hover:text-slate-800">真ん中に戻す</button>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} disabled={busy} className="px-3 py-1.5 text-[13px] rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50">キャンセル</button>
            <button type="button" onClick={save} disabled={busy} className="px-3 py-1.5 text-[13px] rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60">{busy ? '保存中…' : '保存'}</button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
